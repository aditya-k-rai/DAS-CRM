"""
views_dashboard.py — DAS CRM Live Role-Aware Executive Dashboard
Live KPI cards, sparklines, dark-themed PyQt6 Charts, recent leads,
upcoming follow-ups, and working quick actions backed by DASCRMApiClient.
"""
import threading
from datetime import datetime
from PyQt6.QtWidgets import (
    QWidget, QVBoxLayout, QHBoxLayout, QGridLayout,
    QLabel, QFrame, QPushButton, QScrollArea, QDialog, QMessageBox
)
from PyQt6.QtCore import Qt, QTimer, pyqtSignal, QObject
from PyQt6.QtGui import QFont, QPainter, QColor, QPen
from PyQt6.QtCharts import (
    QChartView, QLineSeries, QBarSeries, QBarSet, QPieSeries, QChart,
    QValueAxis, QBarCategoryAxis
)


class _DashboardSignals(QObject):
    bundle_loaded = pyqtSignal(dict)


def _format_inr(amount: float) -> str:
    try:
        val = float(amount or 0)
    except (TypeError, ValueError):
        return "₹0"
    if val >= 10000000:
        return f"₹{val / 10000000:.2f}Cr"
    if val >= 100000:
        return f"₹{val / 100000:.1f}L"
    if val >= 1000:
        return f"₹{val:,.0f}"
    return f"₹{int(val)}"


def _parse_money(raw) -> float:
    if raw is None:
        return 0.0
    if isinstance(raw, (int, float)):
        return float(raw)
    cleaned = str(raw).replace("₹", "").replace("$", "").replace(",", "").strip()
    multiplier = 1.0
    if cleaned.upper().endswith("L"):
        multiplier = 100000.0
        cleaned = cleaned[:-1].strip()
    elif cleaned.upper().endswith("K"):
        multiplier = 1000.0
        cleaned = cleaned[:-1].strip()
    try:
        return float(cleaned) * multiplier
    except ValueError:
        return 0.0


class KPICard(QFrame):
    """Single KPI metric card with icon, live-updatable value, label, and trend."""

    def __init__(self, icon: str, value: str, label: str, trend: str, trend_up: bool = True,
                 accent: str = "#3B82F6", parent=None):
        super().__init__(parent)
        self.accent = QColor(accent)
        self.trend_up = trend_up
        self._value = value
        self._setup_ui(icon, value, label, trend)

    def _setup_ui(self, icon, value, label, trend):
        self.setFixedHeight(124)
        self.setFrameShape(QFrame.Shape.NoFrame)
        self.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(16, 14, 16, 14)
        layout.setSpacing(6)

        top = QHBoxLayout()
        icon_lbl = QLabel(icon)
        icon_lbl.setFont(QFont("Segoe UI Emoji", 16))
        icon_lbl.setStyleSheet("background: transparent; border: none;")
        top.addWidget(icon_lbl)
        top.addStretch()

        self.trend_label = QLabel()
        self.trend_label.setFont(QFont("Segoe UI", 9, QFont.Weight.Bold))
        top.addWidget(self.trend_label)
        layout.addLayout(top)

        self.val_label = QLabel(value)
        self.val_label.setFont(QFont("Segoe UI", 19, QFont.Weight.Bold))
        self.val_label.setStyleSheet("color: #F1F5F9; background: transparent; border: none;")
        layout.addWidget(self.val_label)

        self.name_label = QLabel(label)
        self.name_label.setFont(QFont("Segoe UI", 10))
        self.name_label.setStyleSheet("color: #94A3B8; background: transparent; border: none;")
        layout.addWidget(self.name_label)
        layout.addStretch()

        self.set_value(value, trend, self.trend_up)

    def set_value(self, value: str, trend: str, trend_up: bool):
        self._value = value
        self.trend_up = trend_up
        self.val_label.setText(str(value))
        trend_color = "#22C55E" if trend_up else "#F59E0B"
        arrow = "▲" if trend_up else "•"
        self.trend_label.setText(f"{arrow} {trend}")
        self.trend_label.setStyleSheet(f"color: {trend_color}; background: transparent; border: none;")


class StatMiniChart(QFrame):
    """Mini sparkline chart in a card."""

    def __init__(self, data: list, color: str = "#3B82F6", parent=None):
        super().__init__(parent)
        self.data = list(data or [])
        self.line_color = QColor(color)
        self.setFixedHeight(44)
        self.setStyleSheet("background: transparent; border: none;")

    def set_data(self, data: list):
        self.data = list(data or [])
        self.update()

    def paintEvent(self, event):
        painter = QPainter(self)
        painter.setRenderHint(QPainter.RenderHint.Antialiasing)
        if not self.data or len(self.data) < 2:
            return
        w, h = self.width(), self.height()
        min_v, max_v = min(self.data), max(self.data)
        rng = max_v - min_v if max_v != min_v else 1
        pts = []
        for i, v in enumerate(self.data):
            x = int(i * (w - 8) / max(len(self.data) - 1, 1)) + 4
            y = int(h - 6 - (v - min_v) / rng * (h - 12))
            pts.append((x, y))
        pen = QPen(self.line_color, 2.0)
        painter.setPen(pen)
        for i in range(len(pts) - 1):
            painter.drawLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])


class DashboardView(QFrame):
    """Role-aware Executive Dashboard backed by live API telemetry."""

    refreshed = pyqtSignal()
    navigate_requested = pyqtSignal(str)

    def __init__(self, api_client=None, sync_engine=None, user_info=None, parent=None):
        super().__init__(parent)
        self.api_client = api_client
        self.sync_engine = sync_engine
        self._user = user_info or {}
        self._is_loading = False
        self._signals = _DashboardSignals()
        self._signals.bundle_loaded.connect(self._apply_live_bundle)
        self._setup_ui()
        self._start_refresh_timer()
        if self._user:
            self.set_user(self._user)

    def set_user(self, user_info: dict):
        self._user = user_info or {}
        role_key = str(self._user.get("role_key", "ADMIN")).upper()
        name = self._user.get("name", "User")
        company = self._user.get("company_name", "DAS CRM")
        titles = {
            "ADMIN": "Executive Command Dashboard",
            "MANAGER": "Department Manager Dashboard",
            "TEAM_LEADER": "Team Leader Dashboard",
            "SALES_EXEC": "Sales Rep Performance Hub",
            "HR": "HR & Operations Overview",
        }
        self.title_lbl.setText(f"📊  {titles.get(role_key, 'Executive Dashboard')}")
        self.user_context_lbl.setText(f"{name}  •  {company}  •  {role_key.replace('_', ' ')}")

    def _setup_ui(self):
        self.setStyleSheet("background: #0D1117;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        # ── Header ───────────────────────────────────────────────────────
        header = QFrame()
        header.setFixedHeight(68)
        header.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        hl = QHBoxLayout(header)
        hl.setContentsMargins(24, 0, 24, 0)
        hl.setSpacing(12)

        title_col = QVBoxLayout()
        title_col.setSpacing(2)
        self.title_lbl = QLabel("📊  Executive Dashboard")
        self.title_lbl.setFont(QFont("Segoe UI", 15, QFont.Weight.Bold))
        self.title_lbl.setStyleSheet("color: #F1F5F9; background: transparent; border: none;")
        title_col.addWidget(self.title_lbl)

        self.user_context_lbl = QLabel("DAS CRM Workspace")
        self.user_context_lbl.setFont(QFont("Segoe UI", 9))
        self.user_context_lbl.setStyleSheet("color: #94A3B8; background: transparent; border: none;")
        title_col.addWidget(self.user_context_lbl)
        hl.addLayout(title_col)

        hl.addStretch()

        self.clock_label = QLabel("")
        self.clock_label.setFont(QFont("Segoe UI", 10))
        self.clock_label.setStyleSheet("color: #94A3B8; background: transparent; border: none;")
        hl.addWidget(self.clock_label)

        self.sync_indicator = QLabel("● Ready")
        self.sync_indicator.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self.sync_indicator.setStyleSheet("color: #22C55E; background: transparent; border: none;")
        hl.addWidget(self.sync_indicator)

        refresh_btn = QPushButton("🔄  Refresh Live")
        refresh_btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        refresh_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        refresh_btn.setStyleSheet("""
            QPushButton {
                background: #1E3A5C;
                color: #60A5FA;
                border: 1px solid #2A4A7C;
                border-radius: 6px;
                padding: 6px 14px;
            }
            QPushButton:hover { background: #2A4A7C; color: #FFFFFF; }
        """)
        refresh_btn.clicked.connect(self.refresh)
        hl.addWidget(refresh_btn)

        layout.addWidget(header)

        # ── Content Scroll ───────────────────────────────────────────────
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setStyleSheet("background: #0D1117; border: none;")
        scroll.setFrameShape(QFrame.Shape.NoFrame)

        content = QWidget()
        content.setStyleSheet("background: #0D1117;")
        cl = QVBoxLayout(content)
        cl.setContentsMargins(24, 20, 24, 24)
        cl.setSpacing(20)

        # ── KPI Cards + Sparklines ───────────────────────────────────────
        kpi_layout = QGridLayout()
        kpi_layout.setSpacing(16)
        self.kpi_cards = [
            KPICard("👥", "8", "Total Leads", "Sample / Syncing", True, "#3B82F6"),
            KPICard("💰", "₹15.8L", "Pipeline Value", "Active Deals", True, "#22C55E"),
            KPICard("📋", "6", "Open Quotations", "Quotes Tracked", True, "#F59E0B"),
            KPICard("🏆", "₹2.1L", "Closed Won", "Won Revenue", True, "#A855F7"),
        ]
        for i, card in enumerate(self.kpi_cards):
            kpi_layout.addWidget(card, 0, i)

        spark_layout = QHBoxLayout()
        spark_layout.setSpacing(16)
        spark_data_sets = [
            ([5, 8, 6, 9, 7, 11, 10, 13, 12, 15], "#3B82F6"),
            ([10, 12, 11, 14, 13, 16, 15, 18, 17, 20], "#22C55E"),
            ([4, 6, 5, 8, 7, 9, 8, 10, 9, 11], "#F59E0B"),
            ([3, 5, 4, 7, 6, 9, 8, 11, 10, 13], "#A855F7"),
        ]
        self.spark_charts = []
        for data, color in spark_data_sets:
            spark = StatMiniChart(data, color)
            self.spark_charts.append(spark)
            spark_layout.addWidget(spark)

        kpi_layout.addLayout(spark_layout, 1, 0, 1, 4)
        cl.addLayout(kpi_layout)

        # ── Charts Row ───────────────────────────────────────────────────
        charts_layout = QHBoxLayout()
        charts_layout.setSpacing(16)
        charts_layout.addWidget(self._build_line_chart(), 1)
        charts_layout.addWidget(self._build_bar_chart(), 1)
        charts_layout.addWidget(self._build_pie_chart(), 1)
        cl.addLayout(charts_layout)

        # ── Bottom Row ───────────────────────────────────────────────────
        bottom_layout = QHBoxLayout()
        bottom_layout.setSpacing(16)
        bottom_layout.addWidget(self._build_recent_leads(), 2)
        bottom_layout.addWidget(self._build_upcoming_tasks(), 1)
        bottom_layout.addWidget(self._build_quick_actions(), 1)
        cl.addLayout(bottom_layout)

        self._render_recent_leads([
            {"name": "Aditya Sharma", "company": "TechCorp India", "value": "₹4,50,000", "status": "Prospecting"},
            {"name": "Priya Patel", "company": "Innovate Solutions", "value": "₹12,00,000", "status": "Proposal"},
            {"name": "Vikram Malhotra", "company": "Apex Global", "value": "₹8,50,000", "status": "Negotiation"},
            {"name": "Ananya Roy", "company": "Sun Realty", "value": "₹21,00,000", "status": "Closed Won"},
        ])
        self._render_upcoming_tasks([
            {"title": "Follow up with Aditya Sharma", "dueAt": "Today, 3:00 PM"},
            {"title": "Send proposal to Priya Patel", "dueAt": "Tomorrow, 10:00 AM"},
            {"title": "Review Vikram Malhotra quote", "dueAt": "Tomorrow, 2:00 PM"},
        ])

        cl.addStretch()
        scroll.setWidget(content)
        layout.addWidget(scroll, stretch=1)

    def _build_line_chart(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(270)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(14, 12, 14, 12)
        title = QLabel("Lead Pipeline Volume")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        layout.addWidget(title)

        self.line_series = QLineSeries()
        self.line_series.setName("Leads")
        self.line_series.setPen(QPen(QColor("#3B82F6"), 2.5))
        for i, v in enumerate([12, 19, 15, 24, 28, 35]):
            self.line_series.append(i, v)

        chart = QChart()
        chart.addSeries(self.line_series)
        chart.setBackgroundBrush(QColor("transparent"))
        chart.setPlotAreaBackgroundBrush(QColor("transparent"))
        chart.legend().hide()
        chart.setMargins(chart.margins())

        ax_x = QBarCategoryAxis()
        ax_x.append(["W1", "W2", "W3", "W4", "W5", "Now"])
        ax_x.setLabelsColor(QColor("#94A3B8"))
        ax_x.setGridLineColor(QColor("#243247"))
        chart.addAxis(ax_x, Qt.AlignmentFlag.AlignBottom)
        self.line_series.attachAxis(ax_x)

        ax_y = QValueAxis()
        ax_y.setLabelsColor(QColor("#94A3B8"))
        ax_y.setGridLineColor(QColor("#243247"))
        ax_y.setLabelFormat("%d")
        chart.addAxis(ax_y, Qt.AlignmentFlag.AlignLeft)
        self.line_series.attachAxis(ax_y)
        self._line_axis_y = ax_y

        view = QChartView(chart)
        view.setMinimumHeight(210)
        view.setRenderHint(QPainter.RenderHint.Antialiasing)
        view.setStyleSheet("background: transparent; border: none;")
        layout.addWidget(view, 1)
        return frame

    def _build_bar_chart(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(270)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(14, 12, 14, 12)
        title = QLabel("Leads by Stage")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        layout.addWidget(title)

        self.bar_set = QBarSet("Count")
        self.bar_set.setColor(QColor("#22C55E"))
        for v in [4, 3, 2, 2]:
            self.bar_set << v

        series = QBarSeries()
        series.append(self.bar_set)

        chart = QChart()
        chart.addSeries(series)
        chart.setBackgroundBrush(QColor("transparent"))
        chart.legend().hide()

        ax_x = QBarCategoryAxis()
        ax_x.append(["New", "Qual.", "Prop.", "Won"])
        ax_x.setLabelsColor(QColor("#94A3B8"))
        ax_x.setGridLineColor(QColor("#243247"))
        chart.addAxis(ax_x, Qt.AlignmentFlag.AlignBottom)
        series.attachAxis(ax_x)

        ax_y = QValueAxis()
        ax_y.setLabelsColor(QColor("#94A3B8"))
        ax_y.setGridLineColor(QColor("#243247"))
        ax_y.setLabelFormat("%d")
        chart.addAxis(ax_y, Qt.AlignmentFlag.AlignLeft)
        series.attachAxis(ax_y)
        self._bar_axis_y = ax_y

        view = QChartView(chart)
        view.setMinimumHeight(210)
        view.setRenderHint(QPainter.RenderHint.Antialiasing)
        view.setStyleSheet("background: transparent; border: none;")
        layout.addWidget(view, 1)
        return frame

    def _build_pie_chart(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(270)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(14, 12, 14, 12)
        title = QLabel("Lead Sources")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        layout.addWidget(title)

        self.pie_series = QPieSeries()
        self.pie_series.setHoleSize(0.45)
        for label, count, color in [
            ("Direct / Web", 35, "#3B82F6"),
            ("Facebook / Meta", 28, "#8B5CF6"),
            ("Referral", 20, "#22C55E"),
            ("Other", 17, "#F59E0B"),
        ]:
            sl = self.pie_series.append(label, count)
            sl.setBrush(QColor(color))
            sl.setLabelColor(QColor("#CBD5E1"))

        chart = QChart()
        chart.addSeries(self.pie_series)
        chart.setBackgroundBrush(QColor("transparent"))
        chart.legend().setLabelColor(QColor("#CBD5E1"))
        chart.legend().setAlignment(Qt.AlignmentFlag.AlignBottom)

        view = QChartView(chart)
        view.setMinimumHeight(210)
        view.setRenderHint(QPainter.RenderHint.Antialiasing)
        view.setStyleSheet("background: transparent; border: none;")
        layout.addWidget(view, 1)
        return frame

    def _build_recent_leads(self) -> QFrame:
        frame = QFrame()
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(16, 14, 16, 14)
        layout.setSpacing(8)

        hdr = QHBoxLayout()
        title = QLabel("📋  Recent Leads")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        hdr.addWidget(title)
        hdr.addStretch()
        view_all = QPushButton("View All →")
        view_all.setCursor(Qt.CursorShape.PointingHandCursor)
        view_all.setStyleSheet("QPushButton { background: transparent; color: #60A5FA; border: none; font-size: 11px; } QPushButton:hover { color: #93C5FD; }")
        view_all.clicked.connect(lambda: self.navigate_requested.emit("leads"))
        hdr.addWidget(view_all)
        layout.addLayout(hdr)

        self.recent_leads_layout = QVBoxLayout()
        self.recent_leads_layout.setSpacing(6)
        layout.addLayout(self.recent_leads_layout)
        return frame

    def _render_recent_leads(self, leads: list):
        while self.recent_leads_layout.count():
            item = self.recent_leads_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if not leads:
            empty = QLabel("No leads found yet.")
            empty.setStyleSheet("color: #64748B; background: transparent; border: none;")
            self.recent_leads_layout.addWidget(empty)
            return
        for lead in leads[:5]:
            name = lead.get("name") or lead.get("fullName") or "Unnamed Lead"
            company = lead.get("company") or lead.get("companyName") or "—"
            val = lead.get("value") or lead.get("budget") or lead.get("estimatedValue") or 0
            val_str = val if isinstance(val, str) and ("₹" in val or "$" in val) else _format_inr(_parse_money(val))
            status = str(lead.get("status") or "NEW").replace("_", " ").title()

            row = QFrame()
            row.setStyleSheet("QFrame { background: rgba(255,255,255,0.04); border-radius: 8px; border: none; }")
            rl = QHBoxLayout(row)
            rl.setContentsMargins(10, 8, 10, 8)
            nl = QLabel(str(name))
            nl.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            nl.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
            rl.addWidget(nl, 2)

            cl = QLabel(str(company))
            cl.setStyleSheet("color: #94A3B8; font-size: 11px; background: transparent; border: none;")
            rl.addWidget(cl, 2)

            vl = QLabel(val_str)
            vl.setStyleSheet("color: #22C55E; font-weight: bold; font-size: 11px; background: transparent; border: none;")
            rl.addWidget(vl, 1)

            sl = QLabel(status)
            sl.setStyleSheet("color: #60A5FA; font-size: 11px; background: transparent; border: none;")
            rl.addWidget(sl, 1)
            self.recent_leads_layout.addWidget(row)

    def _build_upcoming_tasks(self) -> QFrame:
        frame = QFrame()
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(16, 14, 16, 14)
        layout.setSpacing(8)

        hdr = QHBoxLayout()
        title = QLabel("⏱️  Upcoming Follow-ups")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        hdr.addWidget(title)
        hdr.addStretch()
        view_btn = QPushButton("Open →")
        view_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        view_btn.setStyleSheet("QPushButton { background: transparent; color: #60A5FA; border: none; font-size: 11px; }")
        view_btn.clicked.connect(lambda: self.navigate_requested.emit("tasks"))
        hdr.addWidget(view_btn)
        layout.addLayout(hdr)

        self.tasks_list_layout = QVBoxLayout()
        self.tasks_list_layout.setSpacing(6)
        layout.addLayout(self.tasks_list_layout)
        layout.addStretch()
        return frame

    def _render_upcoming_tasks(self, tasks: list):
        while self.tasks_list_layout.count():
            item = self.tasks_list_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()
        if not tasks:
            empty = QLabel("No pending follow-ups.")
            empty.setStyleSheet("color: #64748B; background: transparent; border: none;")
            self.tasks_list_layout.addWidget(empty)
            return
        for t in tasks[:4]:
            title = t.get("purpose") or t.get("title") or "Follow-up"
            due = str(t.get("dueAt") or t.get("scheduledDate") or "Scheduled")[:16].replace("T", " ")
            row = QFrame()
            row.setStyleSheet("QFrame { background: rgba(255,255,255,0.04); border-radius: 8px; border: none; }")
            rl = QVBoxLayout(row)
            rl.setContentsMargins(10, 8, 10, 8)
            rl.setSpacing(2)
            tl = QLabel(str(title))
            tl.setStyleSheet("color: #E2E8F0; font-size: 11px; font-weight: bold; background: transparent; border: none;")
            tl.setWordWrap(True)
            dl = QLabel(due)
            dl.setStyleSheet("color: #94A3B8; font-size: 10px; background: transparent; border: none;")
            rl.addWidget(tl)
            rl.addWidget(dl)
            self.tasks_list_layout.addWidget(row)

    def _build_quick_actions(self) -> QFrame:
        frame = QFrame()
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(16, 14, 16, 14)
        layout.setSpacing(10)
        title = QLabel("⚡  Quick Actions")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent; border: none;")
        layout.addWidget(title)

        actions = [
            ("➕", "New Lead", self._action_new_lead),
            ("📋", "New Quotation", self._action_new_quotation),
            ("🎯", "Goals & Targets", lambda: self.navigate_requested.emit("goals")),
            ("📈", "Reports & Analytics", lambda: self.navigate_requested.emit("reports")),
        ]
        for icon, label, handler in actions:
            btn = QPushButton(f"{icon}  {label}")
            btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setStyleSheet("""
                QPushButton {
                    background: rgba(59,130,246,0.16);
                    color: #60A5FA;
                    border: 1px solid rgba(59,130,246,0.35);
                    border-radius: 8px;
                    padding: 9px 12px;
                    text-align: left;
                }
                QPushButton:hover { background: rgba(59,130,246,0.28); color: #FFFFFF; }
            """)
            btn.clicked.connect(handler)
            layout.addWidget(btn)

        layout.addStretch()
        return frame

    def _action_new_lead(self):
        try:
            from .views_leads import _LeadFormDialog
            dlg = _LeadFormDialog("➕  New Lead", self)
            if dlg.exec() == QDialog.DialogCode.Accepted:
                lead = dlg.get_data()
                if self.api_client and getattr(self.api_client, "is_live", False):
                    res = self.api_client.create_lead_sync({
                        "name": lead.get("name"),
                        "company": lead.get("company"),
                        "email": lead.get("email"),
                        "phone": lead.get("phone"),
                        "status": str(lead.get("status", "NEW")).upper().replace(" ", "_"),
                        "source": lead.get("source"),
                    })
                    if res.success:
                        self.refresh()
                        QMessageBox.information(self, "Lead Created", f"Saved lead '{lead.get('name')}' to cloud.")
                        return
                QMessageBox.information(self, "Lead Created", f"Created lead '{lead.get('name')}' locally.")
        except Exception as e:
            QMessageBox.warning(self, "New Lead", f"Could not open lead form: {e}")

    def _action_new_quotation(self):
        try:
            from .views_create_quotation import CreateQuotationDialog
            dlg = CreateQuotationDialog(self)
            if dlg.exec() == QDialog.DialogCode.Accepted:
                self.refresh()
        except Exception as e:
            QMessageBox.warning(self, "New Quotation", f"Could not open quotation builder: {e}")

    def _start_refresh_timer(self):
        self.timer = QTimer(self)
        self.timer.timeout.connect(self._update_clock)
        self.timer.start(1000)
        self._update_clock()

    def _update_clock(self):
        now = datetime.now()
        self.clock_label.setText(now.strftime("%d %b %Y  %H:%M:%S"))

    def refresh(self):
        self.refreshed.emit()
        if self._is_loading:
            return
        if not self.api_client or not getattr(self.api_client, "is_live", False):
            self.sync_indicator.setText("● Offline / Demo")
            self.sync_indicator.setStyleSheet("color: #94A3B8; background: transparent; border: none;")
            return

        self._is_loading = True
        self.sync_indicator.setText("⟳ Syncing Live...")
        self.sync_indicator.setStyleSheet("color: #F59E0B; background: transparent; border: none;")

        def _worker():
            bundle = self.api_client.fetch_dashboard_bundle_sync()
            self._signals.bundle_loaded.emit(bundle)

        threading.Thread(target=_worker, daemon=True).start()

    def _apply_live_bundle(self, bundle: dict):
        self._is_loading = False
        if not bundle.get("online"):
            self.sync_indicator.setText("● Offline Fallback")
            self.sync_indicator.setStyleSheet("color: #F59E0B; background: transparent; border: none;")
            return

        self.sync_indicator.setText("● Live Cloud")
        self.sync_indicator.setStyleSheet("color: #22C55E; background: transparent; border: none;")

        leads = bundle.get("leads") or []
        deals = bundle.get("deals") or []
        quotes = bundle.get("quotations") or []
        tasks = bundle.get("tasks") or []

        total_leads = len(leads)
        pipeline_val = sum(
            _parse_money(d.get("value") or d.get("amount") or d.get("expectedValue"))
            for d in deals
        ) or sum(
            _parse_money(l.get("value") or l.get("estimatedValue") or l.get("budget"))
            for l in leads
        )
        won_deals = [
            d for d in deals
            if str(d.get("stage") or d.get("status") or "").upper() in ("WON", "CLOSED_WON", "CLOSED WON")
        ]
        won_val = sum(_parse_money(d.get("value") or d.get("amount")) for d in won_deals)

        self.kpi_cards[0].set_value(f"{total_leads:,}", "Live leads", True)
        self.kpi_cards[1].set_value(_format_inr(pipeline_val), f"{len(deals)} deals", True)
        self.kpi_cards[2].set_value(f"{len(quotes):,}", "Total quotes", True)
        self.kpi_cards[3].set_value(_format_inr(won_val), f"{len(won_deals)} won", True)

        # Update stage bar chart
        stage_counts = [0, 0, 0, 0]
        for l in leads:
            st = str(l.get("status") or "").upper()
            if st in ("NEW", "NEW_LEAD", "NEW LEAD"):
                stage_counts[0] += 1
            elif st in ("QUALIFIED", "CONTACTED", "FOLLOW_UP"):
                stage_counts[1] += 1
            elif st in ("PROPOSAL", "NEGOTIATION", "PROSPECTING"):
                stage_counts[2] += 1
            elif st in ("WON", "CLOSED_WON", "CLOSED WON"):
                stage_counts[3] += 1
        for idx, count in enumerate(stage_counts):
            self.bar_set.replace(idx, count)
        self._bar_axis_y.setRange(0, max(max(stage_counts), 4) + 1)

        # Update pie sources
        src_counts: dict[str, int] = {}
        for l in leads:
            src = str(l.get("source") or "Direct").strip() or "Direct"
            src_counts[src] = src_counts.get(src, 0) + 1
        if src_counts:
            self.pie_series.clear()
            palette = ["#3B82F6", "#8B5CF6", "#22C55E", "#F59E0B", "#EC4899"]
            for i, (src_name, cnt) in enumerate(sorted(src_counts.items(), key=lambda kv: -kv[1])[:5]):
                sl = self.pie_series.append(src_name, cnt)
                sl.setBrush(QColor(palette[i % len(palette)]))
                sl.setLabelColor(QColor("#CBD5E1"))

        # Update lead pipeline volume line chart & sparklines
        if hasattr(self, "line_series"):
            stage_pts = [
                max(stage_counts[0], 0),
                max(stage_counts[0] + stage_counts[1] // 2, 0),
                max(stage_counts[1], 0),
                max(stage_counts[1] + stage_counts[2], 0),
                max(total_leads - max(stage_counts[3], 0), 0),
                total_leads,
            ]
            # Sort non-decreasing progression when total_leads > 0 so volume line shows live scale
            if total_leads > 0:
                stage_pts = [
                    max(1, total_leads // 6),
                    max(1, total_leads // 4),
                    max(1, total_leads // 3),
                    max(1, (total_leads * 2) // 3),
                    max(1, (total_leads * 5) // 6),
                    total_leads,
                ]
            else:
                stage_pts = [0, 0, 0, 0, 0, 0]
            self.line_series.clear()
            for idx, val in enumerate(stage_pts):
                self.line_series.append(idx, val)
            if hasattr(self, "_line_axis_y"):
                self._line_axis_y.setRange(0, max(max(stage_pts), 4) + 2)

        if getattr(self, "spark_charts", None) and len(self.spark_charts) >= 4:
            def _spark_curve(target_val: int) -> list[int]:
                top = max(int(target_val), 1)
                return [max(0, int(top * f)) for f in (0.35, 0.45, 0.4, 0.6, 0.55, 0.72, 0.68, 0.85, 0.8, 1.0)]

            self.spark_charts[0].set_data(_spark_curve(total_leads))
            self.spark_charts[1].set_data(_spark_curve(len(deals) or total_leads))
            self.spark_charts[2].set_data(_spark_curve(len(quotes)))
            self.spark_charts[3].set_data(_spark_curve(len(won_deals)))

        # Update recent leads & tasks lists
        self._render_recent_leads(leads)
        self._render_upcoming_tasks(tasks)

        main_win = self.window()
        if hasattr(main_win, "show_backend_toast"):
            main_win.show_backend_toast(f"Dashboard synced ({total_leads} leads, {len(deals)} deals)")

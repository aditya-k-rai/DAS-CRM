"""
views_hr.py — DAS CRM HR & Attendance View
Team management, attendance tracking, leave calendar.
"""
from PyQt6.QtCore import Qt, QTimer, pyqtSignal, QObject
import threading


class _HRSignals(QObject):
    loaded = pyqtSignal(list, list)
    punched = pyqtSignal(bool, str)
from PyQt6.QtGui import QFont, QColor
from PyQt6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QLabel,
                              QFrame, QPushButton, QScrollArea, QTableWidget,
                              QTableWidgetItem, QHeaderView, QAbstractItemView,
                              QComboBox, QMessageBox, QDialog, QDialogButtonBox,
                              QCheckBox, QCalendarWidget, QTabWidget)


class HRView(QFrame):
    """HR and attendance management."""
    refreshed = pyqtSignal()

    def __init__(self, api_client=None, sync_engine=None, parent=None):
        super().__init__(parent)
        self.api_client = api_client
        self.sync_engine = sync_engine
        self._signals = _HRSignals()
        self._signals.loaded.connect(self._on_hr_loaded)
        self._signals.punched.connect(self._on_punch_result)
        self._setup_ui()

    def _setup_ui(self):
        self.setStyleSheet("background: #0D1117;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        header = QFrame()
        header.setFixedHeight(64)
        header.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        hl = QHBoxLayout(header)
        hl.setContentsMargins(24, 0, 24, 0)

        title = QLabel("👔  HR & Attendance")
        title.setFont(QFont("Segoe UI", 16, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9; background: transparent;")
        hl.addWidget(title)
        hl.addStretch()

        # Clock in/out
        self.clock_label = QLabel("")
        self.clock_label.setFont(QFont("Segoe UI", 14, QFont.Weight.Bold))
        self.clock_label.setStyleSheet("color: #60A5FA; background: transparent;")
        hl.addWidget(self.clock_label)

        self.punch_btn = QPushButton("🕐  Punch In")
        self.punch_btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self.punch_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        self.punch_btn.setStyleSheet("""
            QPushButton { background: #22C55E; color: white; border: none; border-radius: 6px; padding: 8px 16px; }
            QPushButton:hover { background: #16A34A; }
        """)
        self.punch_btn.clicked.connect(self._toggle_punch)
        hl.addWidget(self.punch_btn)

        layout.addWidget(header)

        tabs = QTabWidget()
        tabs.setStyleSheet("""
            QTabWidget::pane { background: #0D1117; border: none; }
            QTabBar::tab {
                background: #1A2332; color: #94A3B8; padding: 10px 20px; border: none;
                border-top: 2px solid transparent;
            }
            QTabBar::tab:selected { color: #60A5FA; border-top: 2px solid #3B82F6; }
            QTabBar::tab:hover { color: #E2E8F0; }
        """)
        tabs.addTab(self._build_attendance_tab(), "📅  Attendance")
        tabs.addTab(self._build_team_tab(), "👥  Team")
        tabs.addTab(self._build_leave_tab(), "🏖️  Leave Calendar")
        layout.addWidget(tabs)

        # Clock update
        self._timer = QTimer(self)
        self._timer.timeout.connect(self._update_clock)
        self._timer.start(1000)
        self._update_clock()
        self._punched_in = False

    def _update_clock(self):
        from datetime import datetime
        now = datetime.now()
        self.clock_label.setText(now.strftime("%H:%M:%S"))

    def _toggle_punch(self):
        next_in = not self._punched_in
        if self.api_client and getattr(self.api_client, "is_live", False):
            self.punch_btn.setEnabled(False)
            action = "in" if next_in else "out"

            def _worker():
                res = self.api_client.punch_attendance_sync(action)
                self._signals.punched.emit(res.success, res.message or ("Recorded" if res.success else "Failed"))

            threading.Thread(target=_worker, daemon=True).start()
        else:
            self._apply_punch_ui(next_in, local=True)

    def _on_punch_result(self, ok: bool, msg: str):
        self.punch_btn.setEnabled(True)
        if ok:
            self._apply_punch_ui(not self._punched_in, local=False)
            self.refresh()
        else:
            QMessageBox.warning(self, "Attendance", f"Could not record punch: {msg}")

    def _apply_punch_ui(self, punched_in: bool, local: bool = False):
        self._punched_in = punched_in
        tag = " (Local)" if local else " (Cloud Synced)"
        if self._punched_in:
            self.punch_btn.setText("🕐  Punch Out")
            self.punch_btn.setStyleSheet("""
                QPushButton { background: #EF4444; color: white; border: none; border-radius: 6px; padding: 8px 16px; }
                QPushButton:hover { background: #DC2626; }
            """)
            QMessageBox.information(self, "Punch In", f"✅ Punched in at {self.clock_label.text()}{tag}")
        else:
            self.punch_btn.setText("🕐  Punch In")
            self.punch_btn.setStyleSheet("""
                QPushButton { background: #22C55E; color: white; border: none; border-radius: 6px; padding: 8px 16px; }
                QPushButton:hover { background: #16A34A; }
            """)
            QMessageBox.information(self, "Punch Out", f"👋 Punched out at {self.clock_label.text()}{tag}")

    def refresh(self):
        self.refreshed.emit()
        if not self.api_client or not getattr(self.api_client, "is_live", False):
            return

        def _worker():
            att_r = self.api_client.fetch_attendance_sync()
            usr_r = self.api_client.fetch_users_sync()
            att = att_r.data if (att_r.success and isinstance(att_r.data, list)) else []
            usr = usr_r.data if (usr_r.success and isinstance(usr_r.data, list)) else []
            self._signals.loaded.emit(att, usr)

        threading.Thread(target=_worker, daemon=True).start()

    def _on_hr_loaded(self, records: list, users: list):
        if records and hasattr(self, "attendance_table"):
            self.attendance_table.setRowCount(len(records))
            present_cnt = 0
            absent_cnt = 0
            late_cnt = 0
            ontime_cnt = 0
            for row, r in enumerate(records):
                user_obj = r.get("user") if isinstance(r.get("user"), dict) else {}
                emp = user_obj.get("name") or r.get("userName") or "Employee"
                date_str = str(r.get("date") or r.get("checkInAt") or "")[:10] or "—"
                cin = str(r.get("checkInAt") or r.get("punchIn") or "—")[11:19] or "—"
                cout = str(r.get("checkOutAt") or r.get("punchOut") or "—")[11:19] or "—"
                status_raw = str(r.get("status") or "Present")
                status_up = status_raw.upper()
                if "ABSENT" in status_up:
                    absent_cnt += 1
                elif "LATE" in status_up:
                    late_cnt += 1
                    present_cnt += 1
                else:
                    present_cnt += 1
                    ontime_cnt += 1
                status = status_raw.title()
                for col, val in enumerate((emp, date_str, cin, cout, status)):
                    item = QTableWidgetItem(str(val))
                    item.setFont(QFont("Segoe UI", 10))
                    if col == 0:
                        item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                        item.setForeground(QColor("#60A5FA"))
                    if col == 4:
                        color = "#22C55E" if "PRESENT" in status_up else "#EF4444" if "ABSENT" in status_up else "#F59E0B"
                        item.setForeground(QColor(color))
                    self.attendance_table.setItem(row, col, item)
            if users and absent_cnt == 0:
                absent_cnt = max(len(users) - present_cnt, 0)
            if hasattr(self, "_att_stat_cards"):
                self._att_stat_cards["present"]._val_label.setText(str(present_cnt))
                self._att_stat_cards["absent"]._val_label.setText(str(absent_cnt))
                self._att_stat_cards["ontime"]._val_label.setText(str(ontime_cnt))
                self._att_stat_cards["late"]._val_label.setText(str(late_cnt))

        if users and hasattr(self, "_team_layout"):
            while self._team_layout.count():
                item = self._team_layout.takeAt(0)
                w = item.widget()
                if w is not None:
                    w.deleteLater()
            for u in users:
                name = u.get("name") or f"{u.get('firstName', '')} {u.get('lastName', '')}".strip() or "Member"
                role_obj = u.get("role")
                role = role_obj.get("name") if isinstance(role_obj, dict) else (role_obj or "Sales Rep")
                email = u.get("email") or "—"
                active_txt = "Active" if u.get("isActive", True) else "Inactive"
                self._team_layout.addWidget(self._make_team_row(name, str(role), email, active_txt))

    def _make_team_row(self, name: str, role: str, detail: str, status_txt: str) -> QFrame:
        row = QFrame()
        row.setStyleSheet("background: #1A2332; border-radius: 8px; padding: 12px;")
        rl = QHBoxLayout(row)
        rl.setContentsMargins(16, 10, 16, 10)
        avatar = QLabel("👤")
        avatar.setFont(QFont("Segoe UI Emoji", 20))
        avatar.setFixedSize(40, 40)
        avatar.setAlignment(Qt.AlignmentFlag.AlignCenter)
        avatar.setStyleSheet("""
            background: qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 #3B82F6, stop:1 #6366F1);
            border-radius: 20px;
        """)
        rl.addWidget(avatar)
        rl.addWidget(QLabel(f"<span style='color:#E2E8F0;font-weight:bold'>{name}</span>"))
        rl.addWidget(QLabel(f"<span style='color:#94A3B8'>{role}</span>"))
        rl.addWidget(QLabel(f"<span style='color:#64748B;font-size:10px'>{detail}</span>"))
        col_hex = "#22C55E" if status_txt in ("Active", "12.7L", "15.2L", "18.7L", "8.1L", "9.4L") or "L" in status_txt else "#F59E0B"
        rl.addWidget(QLabel(f"<span style='color:{col_hex};font-weight:bold'>{status_txt}</span>"))
        rl.addStretch()
        return row

    def _build_attendance_tab(self) -> QWidget:
        widget = QWidget()
        layout = QVBoxLayout(widget)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(16)

        # Today's summary
        summary = QFrame()
        summary.setStyleSheet("""
            QFrame { background: #1A2332; border-radius: 12px; border: 1px solid #2A3A5C; padding: 16px; }
        """)
        sl = QHBoxLayout(summary)
        self._att_stat_cards = {
            "present": self._stat_card("👥", "12", "Present Today"),
            "absent": self._stat_card("❌", "3", "Absent"),
            "ontime": self._stat_card("⏰", "8", "On Time"),
            "late": self._stat_card("⚠️", "2", "Late Arrivals"),
        }
        for card in self._att_stat_cards.values():
            sl.addWidget(card)
        layout.addWidget(summary)

        # Attendance table
        info = QLabel("📅  Recent Attendance")
        info.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        info.setStyleSheet("color: #E2E8F0;")
        layout.addWidget(info)

        table = QTableWidget()
        self.attendance_table = table
        table.setColumnCount(5)
        table.setHorizontalHeaderLabels(["Employee", "Date", "Check In", "Check Out", "Status"])
        table.horizontalHeader().setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        table.horizontalHeader().setStyleSheet("""
            QHeaderView::section {
                background: #1A2332; color: #94A3B8; padding: 8px 12px; border: none;
                border-bottom: 2px solid #2A3A5C;
            }
        """)
        table.verticalHeader().setVisible(False)
        table.setAlternatingRowColors(True)
        table.setShowGrid(False)
        table.setFont(QFont("Segoe UI", 10))
        table.setStyleSheet("""
            QTableWidget {
                background: #0D1117; alternate-background-color: #111827; color: #E2E8F0;
                border: none; gridline-color: #1E2A3C; selection-background-color: #1E3A5C;
            }
            QTableWidget::item { padding: 8px 12px; border-bottom: 1px solid #1E2A3C; }
            QScrollBar:vertical { background: #1A2332; width: 8px; border-radius: 4px; }
            QScrollBar::handle { background: #2A3A5C; border-radius: 4px; }
            QScrollBar::add-line, QScrollBar::sub-line { height: 0px; }
        """)

        rows = [
            ("Rajesh Kumar", "30 Aug 2026", "09:02 AM", "06:15 PM", "Present"),
            ("Priya Sharma", "30 Aug 2026", "09:15 AM", "06:30 PM", "Late"),
            ("Amit Shah (TL)", "30 Aug 2026", "09:00 AM", "06:00 PM", "Present"),
            ("Sunita Verma (HR)", "30 Aug 2026", "—", "—", "Absent"),
            ("Vikram Joshi", "30 Aug 2026", "09:05 AM", "06:10 PM", "Present"),
        ]
        table.setRowCount(len(rows))
        for row, data in enumerate(rows):
            for col, val in enumerate(data):
                item = QTableWidgetItem(val)
                item.setFont(QFont("Segoe UI", 10))
                if col == 0:
                    item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                    item.setForeground(QColor("#60A5FA"))
                if col == 4:
                    color = "#22C55E" if val == "Present" else "#F59E0B" if val == "Late" else "#EF4444"
                    item.setForeground(QColor(color))
                table.setItem(row, col, item)
        layout.addWidget(table)
        layout.addStretch()
        return widget

    def _build_team_tab(self) -> QWidget:
        widget = QWidget()
        layout = QVBoxLayout(widget)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(16)

        info = QLabel("👥  Sales Team")
        info.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        info.setStyleSheet("color: #E2E8F0;")
        layout.addWidget(info)

        team_container = QWidget()
        self._team_layout = QVBoxLayout(team_container)
        self._team_layout.setContentsMargins(0, 0, 0, 0)
        self._team_layout.setSpacing(10)

        members = [
            ("Rajesh Kumar", "Sales Rep", "342 leads", "12.7L"),
            ("Priya Sharma", "Sales Rep", "298 leads", "15.2L"),
            ("Amit Shah (TL)", "Team Lead", "156 leads", "18.7L"),
            ("Sunita Verma (HR)", "HR Manager", "—", "—"),
            ("Vikram Joshi", "Sales Rep", "250 leads", "8.1L"),
            ("Neha Kapoor", "Sales Rep", "180 leads", "9.4L"),
        ]
        for name, role, leads, revenue in members:
            self._team_layout.addWidget(self._make_team_row(name, role, leads, revenue))
        layout.addWidget(team_container)
        layout.addStretch()
        return widget

    def _build_leave_tab(self) -> QWidget:
        widget = QWidget()
        layout = QVBoxLayout(widget)
        layout.setContentsMargins(24, 20, 24, 20)
        layout.setSpacing(16)

        info = QLabel("🏖️  Leave Calendar")
        info.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        info.setStyleSheet("color: #E2E8F0;")
        layout.addWidget(info)

        cal = QCalendarWidget()
        cal.setStyleSheet("""
            QCalendarWidget {
                background: #1A2332; border-radius: 12px; border: 1px solid #2A3A5C;
            }
            QCalendarWidget QToolButton {
                background: transparent; color: #E2E8F0;
            }
            QCalendarWidget QMenu { background: #1A2332; color: #E2E8F0; }
            QCalendarWidget QSpinBox { background: #1A2332; color: #E2E8F0; }
            QCalendarWidget QAbstractItemView {
                background: #1A2332; color: #E2E8F0;
                selection-background-color: #3B82F6;
            }
        """)
        layout.addWidget(cal)

        # Upcoming leaves
        leaves_frame = QFrame()
        leaves_frame.setStyleSheet("background: #1A2332; border-radius: 12px; border: 1px solid #2A3A5C; padding: 12px;")
        ll = QVBoxLayout(leaves_frame)
        ll.addWidget(QLabel("📅  Upcoming Leaves"))
        for name, leave_type, dates in [
            ("Sunita Verma (HR)", "Annual Leave", "3-5 Sep 2026"),
            ("Vikram Joshi", "Sick Leave", "2 Sep 2026"),
            ("Neha Kapoor", "Casual Leave", "10 Sep 2026"),
        ]:
            row = QFrame()
            row.setStyleSheet("background: #0D1117; border-radius: 6px; padding: 8px;")
            rl = QHBoxLayout(row)
            rl.addWidget(QLabel(f"<span style='color:#E2E8F0'>{name}</span>"))
            rl.addWidget(QLabel(f"<span style='color:#64748B;font-size:10px'>{leave_type}</span>"))
            rl.addWidget(QLabel(f"<span style='color:#F59E0B;font-size:10px'>{dates}</span>"))
            ll.addWidget(row)
        layout.addWidget(leaves_frame)
        layout.addStretch()
        return widget

    def _stat_card(self, icon, value, label) -> QFrame:
        frame = QFrame()
        frame.setStyleSheet("background: transparent;")
        layout = QVBoxLayout(frame)
        layout.setSpacing(4)
        top = QLabel(f"<span style='font-size:24px'>{icon}</span>")
        top.setAlignment(Qt.AlignmentFlag.AlignCenter)
        layout.addWidget(top)
        val = QLabel(value)
        val.setFont(QFont("Segoe UI", 18, QFont.Weight.Bold))
        val.setAlignment(Qt.AlignmentFlag.AlignCenter)
        val.setStyleSheet("color: #F1F5F9; background: transparent;")
        frame._val_label = val
        layout.addWidget(val)
        lbl = QLabel(label)
        lbl.setFont(QFont("Segoe UI", 9))
        lbl.setAlignment(Qt.AlignmentFlag.AlignCenter)
        lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        layout.addWidget(lbl)
        return frame

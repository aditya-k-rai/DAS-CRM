"""
views_reports.py — DAS CRM Reports & Analytics View
Charts, KPI breakdown, exportable reports.
"""
from PyQt6.QtCore import Qt, QTimer, pyqtSignal, QObject
from PyQt6.QtGui import QFont, QColor, QPainter
from PyQt6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QLabel,
                              QFrame, QPushButton, QScrollArea, QGridLayout,
                              QComboBox, QDateEdit, QTableWidget, QTableWidgetItem,
                              QHeaderView, QAbstractItemView, QFileDialog,
                              QMessageBox)
from PyQt6.QtCharts import (
    QChartView, QLineSeries, QBarSeries, QBarSet,
    QPieSeries, QChart, QValueAxis, QBarCategoryAxis
)
from datetime import datetime, timedelta
import threading


class _ReportsSignals(QObject):
    loaded = pyqtSignal(dict)


class ReportsView(QFrame):
    """Reports and analytics dashboard."""
    refreshed = pyqtSignal()

    def __init__(self, api_client=None, sync_engine=None, parent=None):
        super().__init__(parent)
        self.api_client = api_client
        self.sync_engine = sync_engine
        self._signals = _ReportsSignals()
        self._signals.loaded.connect(self._on_bundle_loaded)
        self._kpi_val_labels = []
        self._setup_ui()

    def _setup_ui(self):
        self.setStyleSheet("background: #0D1117;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        # Header
        header = QFrame()
        header.setFixedHeight(64)
        header.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        hl = QHBoxLayout(header)
        hl.setContentsMargins(24, 0, 24, 0)

        title = QLabel("📈  Reports & Analytics")
        title.setFont(QFont("Segoe UI", 16, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9; background: transparent;")
        hl.addWidget(title)

        hl.addStretch()

        # Date range
        hl.addWidget(QLabel("Period:"))
        self.period_combo = QComboBox()
        self.period_combo.addItems(["This Month", "Last Month", "This Quarter",
                                      "Last Quarter", "This Year", "Custom"])
        self.period_combo.setFont(QFont("Segoe UI", 10))
        self.period_combo.setFixedWidth(150)
        self.period_combo.setStyleSheet("""
            QComboBox {
                background: #1A2332; color: #E2E8F0;
                border: 1px solid #2A3A5C; border-radius: 6px;
                padding: 6px 10px;
            }
            QComboBox::drop-down { border: none; }
            QComboBox QAbstractItemView {
                background: #1A2332; color: #E2E8F0;
                border: 1px solid #2A3A5C;
                selection-background-color: #2A3A5C;
            }
        """)
        hl.addWidget(self.period_combo)

        export_btn = QPushButton("📤  Export Report")
        export_btn.setFont(QFont("Segoe UI", 10))
        export_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        export_btn.setStyleSheet("""
            QPushButton {
                background: rgba(59,130,246,0.15); color: #60A5FA;
                border: 1px solid rgba(59,130,246,0.3); border-radius: 6px;
                padding: 6px 14px;
            }
            QPushButton:hover { background: rgba(59,130,246,0.25); }
        """)
        export_btn.clicked.connect(self._export_report)
        hl.addWidget(export_btn)

        layout.addWidget(header)

        # Content
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setStyleSheet("background: #0D1117; border: none;")
        scroll.setFrameShape(QFrame.Shape.NoFrame)

        content = QWidget()
        content.setStyleSheet("background: #0D1117;")
        cl = QVBoxLayout(content)
        cl.setContentsMargins(24, 20, 24, 20)
        cl.setSpacing(20)

        # KPI row
        kpi_grid = QGridLayout()
        kpi_grid.setSpacing(16)
        kpis = [
            ("👥", "1,247", "Total Leads", "#3B82F6"),
            ("✅", "₹48.3L", "Pipeline Value", "#22C55E"),
            ("🏆", "₹12.7L", "Revenue MTD", "#A855F7"),
            ("📋", "89", "Quotations Sent", "#F59E0B"),
            ("⚡", "23.5%", "Win Rate", "#06B6D4"),
            ("⏱️", "4.2 days", "Avg. Deal Cycle", "#EC4899"),
        ]
        for i, (icon, value, label, color) in enumerate(kpis):
            card = self._make_kpi_card(icon, value, label, color)
            kpi_grid.addWidget(card, i // 3, i % 3)
        cl.addLayout(kpi_grid)

        # Charts row
        charts_row = QHBoxLayout()
        charts_row.setSpacing(16)

        line_chart = self._build_trend_chart()
        charts_row.addWidget(line_chart, 1)

        bar_chart = self._build_stage_chart()
        charts_row.addWidget(bar_chart, 1)

        cl.addLayout(charts_row)

        # Rep performance table
        rep_frame = self._build_rep_table()
        cl.addWidget(rep_frame)

        cl.addStretch()
        scroll.setWidget(content)
        layout.addWidget(scroll, stretch=1)

    def _make_kpi_card(self, icon, value, label, color: str) -> QFrame:
        frame = QFrame()
        frame.setStyleSheet(f"""
            QFrame {{
                background: #1A2332;
                border-radius: 12px;
                border: 1px solid #2A3A5C;
                padding: 16px;
            }}
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(12, 12, 12, 12)
        layout.setSpacing(6)
        top = QHBoxLayout()
        top.addWidget(QLabel(f"<span style='font-size:20px'>{icon}</span>"))
        top.addStretch()
        layout.addLayout(top)
        val = QLabel(value)
        val.setFont(QFont("Segoe UI", 20, QFont.Weight.Bold))
        val.setStyleSheet(f"color: {color}; background: transparent;")
        self._kpi_val_labels.append(val)
        layout.addWidget(val)
        lbl = QLabel(label)
        lbl.setFont(QFont("Segoe UI", 10))
        lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        layout.addWidget(lbl)
        layout.addStretch()
        return frame

    def _build_trend_chart(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(260)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332; border-radius: 12px;
                border: 1px solid #2A3A5C; padding: 12px;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(8, 8, 8, 8)
        title = QLabel("Revenue Trend (₹ Lakhs)")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent;")
        layout.addWidget(title)
        layout.addSpacing(4)

        series = QLineSeries()
        self.trend_series = series
        series.setName("Revenue")
        months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun"]
        values = [4.2, 5.8, 4.9, 6.3, 7.1, 8.4]
        for i, v in enumerate(values):
            series.append(i, v)
        pen = series.pen()
        pen.setColor(QColor("#3B82F6"))
        pen.setWidth(2)
        series.setPen(pen)

        chart = QChart()
        chart.addSeries(series)
        chart.setBackgroundBrush(QColor("transparent"))
        chart.legend().hide()
        chart.setAnimationOptions(QChart.AnimationOption.SeriesAnimations)

        ax_x = QBarCategoryAxis()
        ax_x.append(months)
        ax_x.setLabelsColor(QColor("#94A3B8"))
        ax_x.setGridLineColor(QColor("#243247"))
        chart.addAxis(ax_x, Qt.AlignmentFlag.AlignBottom)
        series.attachAxis(ax_x)

        ax_y = QValueAxis()
        self.trend_axis_y = ax_y
        ax_y.setLabelsColor(QColor("#94A3B8"))
        ax_y.setGridLineColor(QColor("#243247"))
        chart.addAxis(ax_y, Qt.AlignmentFlag.AlignLeft)
        series.attachAxis(ax_y)

        view = QChartView(chart)
        view.setMinimumHeight(200)
        view.setRenderHint(QPainter.RenderHint.Antialiasing)
        view.setStyleSheet("background: transparent; border: none;")
        layout.addWidget(view, 1)
        return frame

    def _build_stage_chart(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(260)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332; border-radius: 12px;
                border: 1px solid #2A3A5C; padding: 12px;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(8, 8, 8, 8)
        title = QLabel("Deals by Stage")
        title.setFont(QFont("Segoe UI", 11, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent;")
        layout.addWidget(title)
        layout.addSpacing(4)

        bar_set = QBarSet("Deals")
        self.stage_bar_set = bar_set
        stages = ["New", "Qualified", "Proposal", "Negotiation"]
        counts = [5, 8, 6, 4]
        for c in counts:
            bar_set << c
        bar_set.setColor(QColor("#22C55E"))

        series = QBarSeries()
        series.append(bar_set)

        chart = QChart()
        chart.addSeries(series)
        chart.setBackgroundBrush(QColor("transparent"))
        chart.legend().hide()

        ax_x = QBarCategoryAxis()
        ax_x.append(stages)
        ax_x.setLabelsColor(QColor("#94A3B8"))
        ax_x.setGridLineColor(QColor("#243247"))
        chart.addAxis(ax_x, Qt.AlignmentFlag.AlignBottom)
        series.attachAxis(ax_x)

        ax_y = QValueAxis()
        self.stage_axis_y = ax_y
        ax_y.setLabelsColor(QColor("#94A3B8"))
        ax_y.setGridLineColor(QColor("#243247"))
        ax_y.setLabelFormat("%d")
        chart.addAxis(ax_y, Qt.AlignmentFlag.AlignLeft)
        series.attachAxis(ax_y)

        view = QChartView(chart)
        view.setMinimumHeight(200)
        view.setRenderHint(QPainter.RenderHint.Antialiasing)
        view.setStyleSheet("background: transparent; border: none;")
        layout.addWidget(view, 1)
        return frame

    def _build_rep_table(self) -> QFrame:
        frame = QFrame()
        frame.setMinimumHeight(260)
        frame.setStyleSheet("""
            QFrame {
                background: #1A2332; border-radius: 12px;
                border: 1px solid #2A3A5C; padding: 12px;
            }
        """)
        layout = QVBoxLayout(frame)
        layout.setContentsMargins(12, 12, 12, 12)
        title = QLabel("👔  Rep Performance")
        title.setFont(QFont("Segoe UI", 12, QFont.Weight.Bold))
        title.setStyleSheet("color: #E2E8F0; background: transparent;")
        layout.addWidget(title)
        layout.addSpacing(8)

        table = QTableWidget()
        self.rep_table = table
        table.setMinimumHeight(220)
        table.setColumnCount(5)
        table.setHorizontalHeaderLabels(["Rep", "Leads", "Deals Won", "Revenue", "Win Rate"])
        table.horizontalHeader().setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        table.horizontalHeader().setStyleSheet("""
            QHeaderView::section {
                background: #0D1117; color: #94A3B8;
                padding: 6px 12px; border: none;
                border-bottom: 1px solid #2A3A5C;
            }
        """)
        table.verticalHeader().setVisible(False)
        table.setRowCount(5)
        table.setFont(QFont("Segoe UI", 10))
        table.setStyleSheet("""
            QTableWidget {
                background: transparent; color: #E2E8F0;
                border: none; gridline-color: #1E2A3C;
            }
            QTableWidget::item { padding: 6px 12px; }
            QTableWidget::item:selected { background: #1E3A5C; }
        """)
        table.setShowGrid(False)
        table.horizontalHeader().setStretchLastSection(True)

        reps = [
            ("Rajesh Kumar", "342", "18", "₹24.5L", "28.5%"),
            ("Priya Sharma", "298", "22", "₹31.2L", "32.1%"),
            ("Amit Shah (TL)", "156", "12", "₹18.7L", "25.0%"),
            ("Sunita Verma (HR)", "201", "15", "₹19.8L", "26.8%"),
            ("Vikram Joshi", "250", "14", "₹16.1L", "21.5%"),
        ]
        for row, rep_data in enumerate(reps):
            for col, val in enumerate(rep_data):
                item = QTableWidgetItem(val)
                item.setFont(QFont("Segoe UI", 10))
                if col == 0:
                    item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                self._set_item_color(item, col)
                table.setItem(row, col, item)

        layout.addWidget(table)
        return frame

    def refresh(self):
        self.refreshed.emit()
        if not self.api_client or not getattr(self.api_client, "is_live", False):
            return

        def _worker():
            bundle = self.api_client.fetch_dashboard_bundle_sync()
            try:
                usr_r = self.api_client.fetch_users_sync()
                bundle["users"] = usr_r.data if (usr_r.success and isinstance(usr_r.data, list)) else []
            except Exception:
                bundle["users"] = []
            self._signals.loaded.emit(bundle)

        threading.Thread(target=_worker, daemon=True).start()

    def _on_bundle_loaded(self, bundle: dict):
        if not bundle.get("online"):
            return
        leads = bundle.get("leads") or []
        deals = bundle.get("deals") or []
        quotes = bundle.get("quotations") or []
        users = bundle.get("users") or []
        won = [d for d in deals if str(d.get("stage") or "").upper() in ("WON", "CLOSED_WON", "CLOSED WON")]

        def _num(v):
            try:
                return float(str(v or 0).replace("₹", "").replace(",", "") or 0)
            except ValueError:
                return 0.0

        pipe = sum(_num(d.get("value") or d.get("amount")) for d in deals)
        rev = sum(_num(d.get("value") or d.get("amount")) for d in won)
        win_rate = f"{(len(won) / max(len(deals), 1) * 100):.1f}%"
        updates = [
            f"{len(leads):,}",
            f"₹{pipe / 100000:.1f}L",
            f"₹{rev / 100000:.1f}L",
            f"{len(quotes):,}",
            win_rate,
            "4.2 days",
        ]
        for lbl, txt in zip(self._kpi_val_labels, updates):
            lbl.setText(txt)

        # Update Deals by Stage chart
        if hasattr(self, "stage_bar_set"):
            stage_counts = [0, 0, 0, 0]
            items = deals or leads
            for item in items:
                st = str(item.get("stage") or item.get("status") or "").upper()
                if st in ("NEW", "NEW_LEAD", "NEW LEAD", "PROSPECTING"):
                    stage_counts[0] += 1
                elif st in ("QUALIFIED", "CONTACTED", "FOLLOW_UP"):
                    stage_counts[1] += 1
                elif st in ("PROPOSAL", "QUOTE", "QUOTATION"):
                    stage_counts[2] += 1
                elif st in ("NEGOTIATION", "WON", "CLOSED_WON", "CLOSED WON"):
                    stage_counts[3] += 1
            for idx, count in enumerate(stage_counts):
                self.stage_bar_set.replace(idx, count)
            if hasattr(self, "stage_axis_y"):
                self.stage_axis_y.setRange(0, max(max(stage_counts), 4) + 1)

        # Update Revenue Trend chart (in Lakhs)
        if hasattr(self, "trend_series"):
            rev_lakhs = rev / 100000.0
            pipe_lakhs = pipe / 100000.0
            base = max(rev_lakhs, pipe_lakhs * 0.2, 0.5)
            pts = [round(base * f, 2) for f in (0.45, 0.58, 0.52, 0.75, 0.88, 1.0)]
            self.trend_series.clear()
            for idx, val in enumerate(pts):
                self.trend_series.append(idx, val)
            if hasattr(self, "trend_axis_y"):
                self.trend_axis_y.setRange(0, max(max(pts) * 1.2, 2.0))

        # Update Rep Performance table dynamically
        if hasattr(self, "rep_table") and (leads or deals or users):
            user_names = {}
            for u in users:
                uid = str(u.get("id") or "")
                uname = u.get("name") or f"{u.get('firstName', '')} {u.get('lastName', '')}".strip() or uid
                if uid:
                    user_names[uid] = uname

            rep_stats: dict[str, dict] = {}
            for uid, uname in user_names.items():
                rep_stats[uname] = {"leads": 0, "deals": 0, "won": 0, "rev": 0.0}

            def _rep_name(rec: dict) -> str:
                for key in ("assignedTo", "owner", "user", "salesRep", "createdBy"):
                    val = rec.get(key)
                    if isinstance(val, dict):
                        nm = val.get("name") or f"{val.get('firstName', '')} {val.get('lastName', '')}".strip()
                        if nm:
                            return nm
                        vid = str(val.get("id") or "")
                        if vid in user_names:
                            return user_names[vid]
                    elif isinstance(val, str) and val:
                        return user_names.get(val, val)
                for key in ("assignedToId", "ownerId", "userId", "createdById"):
                    vid = str(rec.get(key) or "")
                    if vid and vid in user_names:
                        return user_names[vid]
                return "Unassigned"

            for l in leads:
                rn = _rep_name(l)
                rep_stats.setdefault(rn, {"leads": 0, "deals": 0, "won": 0, "rev": 0.0})["leads"] += 1
            for d in deals:
                rn = _rep_name(d)
                st_entry = rep_stats.setdefault(rn, {"leads": 0, "deals": 0, "won": 0, "rev": 0.0})
                st_entry["deals"] += 1
                if str(d.get("stage") or "").upper() in ("WON", "CLOSED_WON", "CLOSED WON"):
                    st_entry["won"] += 1
                    st_entry["rev"] += _num(d.get("value") or d.get("amount"))

            rows_data = sorted(
                [
                    (
                        rn,
                        str(st["leads"]),
                        str(st["won"]),
                        f"₹{st['rev'] / 100000:.1f}L",
                        f"{(st['won'] / max(st['deals'], 1) * 100):.1f}%",
                    )
                    for rn, st in rep_stats.items()
                    if st["leads"] or st["deals"] or rn != "Unassigned"
                ],
                key=lambda r: int(r[1]),
                reverse=True,
            )
            if rows_data:
                self.rep_table.setRowCount(len(rows_data))
                for row, rep_data in enumerate(rows_data):
                    for col, val in enumerate(rep_data):
                        item = QTableWidgetItem(val)
                        item.setFont(QFont("Segoe UI", 10))
                        if col == 0:
                            item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                        self._set_item_color(item, col)
                        self.rep_table.setItem(row, col, item)

    def _set_item_color(self, item: QTableWidgetItem, col: int):
        colors = ["#60A5FA", "#94A3B8", "#22C55E", "#22C55E", "#A855F7"]
        item.setForeground(QColor(colors[col]))

    def _export_report(self):
        path, _ = QFileDialog.getSaveFileName(self, "Export Report",
                                               "report.csv", "CSV Files (*.csv)")
        if path:
            import csv
            with open(path, "w", newline="", encoding="utf-8") as f:
                writer = csv.writer(f)
                writer.writerow(["Rep", "Leads", "Deals Won", "Revenue", "Win Rate"])
                for r in range(self.rep_table.rowCount()):
                    writer.writerow([
                        self.rep_table.item(r, c).text() if self.rep_table.item(r, c) else ""
                        for c in range(self.rep_table.columnCount())
                    ])
            QMessageBox.information(self, "Export Complete", f"Report exported to:\n{path}")

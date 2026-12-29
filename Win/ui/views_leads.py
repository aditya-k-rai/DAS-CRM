"""
views_leads.py — DAS CRM Leads View
Full leads management with spreadsheet grid, create/edit/delete, search,
filter, bulk actions, CSV import, Google Sheets sync, column management.
"""
import csv
import io
import json
import os
import threading
import webbrowser
from datetime import datetime
from typing import Any, Optional

from PyQt6.QtCore import (Qt, QTimer, QObject, QStringListModel, QSortFilterProxyModel,
                            QRegularExpression, pyqtSignal)
from PyQt6.QtGui import QFont, QAction, QColor, QPainter, QBrush, QPen
from PyQt6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QGridLayout,
                              QLabel, QFrame, QPushButton, QScrollArea,
                              QSizePolicy, QSpacerItem, QTableWidget,
                              QTableWidgetItem, QHeaderView, QAbstractItemView,
                              QLineEdit, QComboBox, QCheckBox, QMenuBar,
                              QMenu, QToolButton, QFileDialog, QDialog,
                              QDialogButtonBox, QFormLayout, QTextEdit,
                              QSpinBox, QDoubleSpinBox, QProgressBar,
                              QMessageBox, QStyledItemDelegate, QStyleFactory,
                              QTabWidget, QSplitter, QGroupBox, QListWidget,
                              QListWidgetItem, QCalendarWidget)


class StatusBadgeDelegate(QStyledItemDelegate):
    """Renders status cells as colored badges."""
    STATUS_COLORS = {
        "NEW LEAD": "#3B82F6",
        "QUALIFIED": "#22C55E",
        "PROSPECTING": "#F59E0B",
        "NEGOTIATION": "#8B5CF6",
        "CLOSED WON": "#10B981",
        "CLOSED LOST": "#EF4444",
        "CONTACTED": "#06B6D4",
        "FOLLOW UP": "#EC4899",
    }
    def paint(self, painter, option, index):
        text = index.data(Qt.ItemDataRole.DisplayRole)
        if not text:
            return super().paint(painter, option, index)
        color = self.STATUS_COLORS.get(text.upper(), "#64748B")
        option.displayAlignment = Qt.AlignmentFlag.AlignCenter
        painter.save()
        painter.fillRect(option.rect.adjusted(2, 3, -2, -3), QColor(color + "22"))
        painter.setPen(QColor(color))
        painter.drawText(option.rect.adjusted(4, 0, -4, 0),
                         int(Qt.AlignmentFlag.AlignVCenter | Qt.AlignmentFlag.AlignHCenter),
                         text)
        painter.restore()


class _LeadsSignals(QObject):
    loaded = pyqtSignal(list, bool, str)


class LeadsView(QFrame):
    """Full leads management view with spreadsheet grid."""
    refreshed = pyqtSignal()

    # ── Sample data ──────────────────────────────────────────────────────
    SAMPLE_LEADS = [
        {"id": "1", "name": "Aditya Sharma", "company": "TechCorp India",
         "email": "aditya.s@techcorp.in", "phone": "+91 98765 43210",
         "status": "Prospecting", "value": "₹45,000", "source": "Facebook Ads",
         "priority": "High", "city": "Mumbai", "assignedRep": "Rajesh Kumar"},
        {"id": "2", "name": "Priya Patel", "company": "Innovate Solutions",
         "email": "priya.p@innovate.io", "phone": "+91 98123 76543",
         "status": "Proposal", "value": "₹1,20,000", "source": "Google Ads",
         "priority": "High", "city": "Bangalore", "assignedRep": "Priya Sharma"},
        {"id": "3", "name": "Vikram Malhotra", "company": "Apex Global",
         "email": "vikram.m@apexind.com", "phone": "+91 99887 11223",
         "status": "Negotiation", "value": "₹85,000", "source": "WhatsApp Web",
         "priority": "Medium", "city": "Delhi", "assignedRep": "Amit Shah (TL)"},
        {"id": "4", "name": "Ananya Roy", "company": "Sun Realty",
         "email": "ananya.r@sunrealty.com", "phone": "+91 97654 32109",
         "status": "Closed Won", "value": "₹2,10,000", "source": "Website Form",
         "priority": "High", "city": "Pune", "assignedRep": "Sunita Verma (HR)"},
        {"id": "5", "name": "Rahul Singh", "company": "NexGen Finance",
         "email": "rahul.s@nexgen.in", "phone": "+91 98345 67890",
         "status": "New Lead", "value": "₹32,000", "source": "Referral",
         "priority": "Low", "city": "Chennai", "assignedRep": "Vikram Joshi"},
        {"id": "6", "name": "Sneha Gupta", "company": "Quantum Retail",
         "email": "sneha.g@quantumretail.com", "phone": "+91 99012 34567",
         "status": "Qualified", "value": "₹75,000", "source": "LinkedIn",
         "priority": "Medium", "city": "Hyderabad", "assignedRep": "Neha Kapoor"},
        {"id": "7", "name": "Arjun Mehta", "company": "Zenith Logistics",
         "email": "arjun.m@zenithlog.com", "phone": "+91 99456 78901",
         "status": "Follow Up", "value": "₹55,000", "source": "Cold Call",
         "priority": "Medium", "city": "Kolkata", "assignedRep": "Rajesh Kumar"},
        {"id": "8", "name": "Kavita Nair", "company": "Omega Health",
         "email": "kavita.n@omegahealth.in", "phone": "+91 99801 23456",
         "status": "New Lead", "value": "₹28,000", "source": "Facebook Ads",
         "priority": "Low", "city": "Ahmedabad", "assignedRep": "Priya Sharma"},
    ]

    COLUMNS = ["Name", "Company", "Email", "Phone", "Status", "Value",
               "Source", "Priority", "City", "Assigned Rep"]

    def __init__(self, api_client=None, sync_engine=None, parent=None):
        super().__init__(parent)
        self.api_client = api_client
        self.sync_engine = sync_engine
        self._signals = _LeadsSignals()
        self._signals.loaded.connect(self._on_leads_loaded)
        self.leads = list(self.SAMPLE_LEADS)
        self._setup_ui()
        self._populate_table()

    def _setup_ui(self):
        self.setStyleSheet("background: #0D1117;")
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.setSpacing(0)

        # ── Header ───────────────────────────────────────────────────────
        header = QFrame()
        header.setFixedHeight(64)
        header.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        hl = QHBoxLayout(header)
        hl.setContentsMargins(24, 0, 24, 0)

        title = QLabel("👥  Leads Management")
        title.setFont(QFont("Segoe UI", 16, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9; background: transparent;")
        hl.addWidget(title)

        hl.addStretch()

        # Lead count
        self.count_label = QLabel("0 leads")
        self.count_label.setFont(QFont("Segoe UI", 11))
        self.count_label.setStyleSheet("color: #94A3B8; background: transparent;")
        hl.addWidget(self.count_label)

        hl.addSpacing(8)

        # Refresh button
        refresh_btn = QPushButton("🔄  Refresh")
        refresh_btn.setFont(QFont("Segoe UI", 10))
        refresh_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        refresh_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                color: #94A3B8;
                border: 1px solid #2A3A5C;
                border-radius: 6px;
                padding: 6px 12px;
            }
            QPushButton:hover { background: rgba(255,255,255,0.06); color: #E2E8F0; }
        """)
        refresh_btn.clicked.connect(self.refresh)
        hl.addWidget(refresh_btn)

        # Import button
        import_btn = QPushButton("📥  Import")
        import_btn.setFont(QFont("Segoe UI", 10))
        import_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        import_btn.setStyleSheet("""
            QPushButton {
                background: rgba(59,130,246,0.15);
                color: #60A5FA;
                border: 1px solid rgba(59,130,246,0.3);
                border-radius: 6px;
                padding: 6px 14px;
            }
            QPushButton:hover { background: rgba(59,130,246,0.25); }
        """)
        import_btn.clicked.connect(self._show_import_dialog)
        hl.addWidget(import_btn)

        # Add lead button
        add_btn = QPushButton("➕  Add Lead")
        add_btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        add_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        add_btn.setStyleSheet("""
            QPushButton {
                background: #3B82F6;
                color: white;
                border: none;
                border-radius: 6px;
                padding: 6px 16px;
            }
            QPushButton:hover { background: #2563EB; }
        """)
        add_btn.clicked.connect(self._show_add_lead_dialog)
        hl.addWidget(add_btn)

        layout.addWidget(header)

        # ── Toolbar ─────────────────────────────────────────────────────
        toolbar = QFrame()
        toolbar.setFixedHeight(52)
        toolbar.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        tl = QHBoxLayout(toolbar)
        tl.setContentsMargins(24, 0, 24, 0)

        self.search_box = QLineEdit()
        self.search_box.setPlaceholderText("🔍  Search leads...")
        self.search_box.setFont(QFont("Segoe UI", 10))
        self.search_box.setFixedWidth(260)
        self.search_box.setStyleSheet("""
            QLineEdit {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 6px;
                padding: 6px 12px;
            }
            QLineEdit:focus { border-color: #3B82F6; }
        """)
        self.search_box.textChanged.connect(self._on_search)
        tl.addWidget(self.search_box)

        tl.addSpacing(8)

        # Status filter
        self.status_filter = QComboBox()
        self.status_filter.addItems(["All Status", "New Lead", "Qualified", "Prospecting",
                                      "Proposal", "Negotiation", "Follow Up",
                                      "Closed Won", "Closed Lost"])
        self.status_filter.setFont(QFont("Segoe UI", 10))
        self.status_filter.setFixedWidth(150)
        self.status_filter.setStyleSheet("""
            QComboBox {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 6px;
                padding: 6px 10px;
            }
            QComboBox::drop-down { border: none; }
            QComboBox::down-arrow { image: none; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 5px solid #64748B; }
            QComboBox QAbstractItemView {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                selection-background-color: #2A3A5C;
            }
        """)
        self.status_filter.currentIndexChanged.connect(self._on_filter)
        tl.addWidget(self.status_filter)

        # Priority filter
        self.priority_filter = QComboBox()
        self.priority_filter.addItems(["All Priority", "High", "Medium", "Low"])
        self.priority_filter.setFont(QFont("Segoe UI", 10))
        self.priority_filter.setFixedWidth(130)
        self.priority_filter.setStyleSheet(self.status_filter.styleSheet())
        self.priority_filter.currentIndexChanged.connect(self._on_filter)
        tl.addWidget(self.priority_filter)

        tl.addStretch()

        # Column settings
        col_btn = QPushButton("⚙️  Columns")
        col_btn.setFont(QFont("Segoe UI", 10))
        col_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        col_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                color: #94A3B8;
                border: 1px solid #2A3A5C;
                border-radius: 6px;
                padding: 6px 12px;
            }
            QPushButton:hover { background: rgba(255,255,255,0.06); color: #E2E8F0; }
        """)
        col_btn.clicked.connect(self._show_column_settings)
        tl.addWidget(col_btn)

        # Export
        export_btn = QPushButton("📤  Export")
        export_btn.setFont(QFont("Segoe UI", 10))
        export_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        export_btn.setStyleSheet(col_btn.styleSheet())
        export_btn.clicked.connect(self._export_csv)
        tl.addWidget(export_btn)

        layout.addWidget(toolbar)

        # ── Table ────────────────────────────────────────────────────────
        self.table = QTableWidget()
        self.table.setColumnCount(len(self.COLUMNS))
        self.table.setHorizontalHeaderLabels(self.COLUMNS)
        self.table.horizontalHeader().setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self.table.horizontalHeader().setStyleSheet("""
            QHeaderView::section {
                background: #1A2332;
                color: #94A3B8;
                padding: 8px 12px;
                border: none;
                border-bottom: 2px solid #2A3A5C;
                border-right: 1px solid #1E2A3C;
            }
        """)
        self.table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Interactive)
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setSelectionMode(QAbstractItemView.SelectionMode.ExtendedSelection)
        self.table.setAlternatingRowColors(True)
        self.table.setShowGrid(False)
        self.table.setFont(QFont("Segoe UI", 10))
        self.table.setStyleSheet("""
            QTableWidget {
                background: #0D1117;
                alternate-background-color: #111827;
                color: #E2E8F0;
                border: none;
                gridline-color: #1E2A3C;
                selection-background-color: #1E3A5C;
                selection-color: #F1F5F9;
            }
            QTableWidget::item {
                padding: 8px 12px;
                border-bottom: 1px solid #1E2A3C;
                border-right: none;
            }
            QTableWidget::item:selected { background: #1E3A5C; }
            QScrollBar:vertical {
                background: #1A2332;
                width: 8px;
                border-radius: 4px;
            }
            QScrollBar::handle { background: #2A3A5C; border-radius: 4px; }
            QScrollBar::add-line, QScrollBar::sub-line { height: 0px; }
        """)
        self.table.setItemDelegateForColumn(4, StatusBadgeDelegate(self.table))
        self.table.cellDoubleClicked.connect(self._on_cell_double_click)
        self.table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.table.customContextMenuRequested.connect(self._show_context_menu)
        layout.addWidget(self.table)

        # ── Status Bar ───────────────────────────────────────────────────
        status_bar = QFrame()
        status_bar.setFixedHeight(32)
        status_bar.setStyleSheet("background: #0D1117; border-top: 1px solid #1E2A3C;")
        sl = QHBoxLayout(status_bar)
        sl.setContentsMargins(24, 0, 24, 0)

        self.status_label = QLabel("✓ Showing all leads")
        self.status_label.setFont(QFont("Segoe UI", 9))
        self.status_label.setStyleSheet("color: #64748B; background: transparent;")
        sl.addWidget(self.status_label)

        sl.addStretch()

        bulk_delete_btn = QPushButton("🗑️  Delete Selected")
        bulk_delete_btn.setFont(QFont("Segoe UI", 9))
        bulk_delete_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        bulk_delete_btn.setStyleSheet("""
            QPushButton {
                background: transparent;
                color: #EF4444;
                border: none;
                border-radius: 4px;
                padding: 2px 8px;
            }
            QPushButton:hover { background: rgba(239,68,68,0.1); }
        """)
        bulk_delete_btn.clicked.connect(self._bulk_delete)
        sl.addWidget(bulk_delete_btn)

        layout.addWidget(status_bar)

    def refresh(self):
        self.refreshed.emit()
        if not self.api_client or not getattr(self.api_client, "is_live", False):
            self.status_label.setText(f"✓ Showing {len(self.leads)} local/demo leads")
            return
        self.status_label.setText("⟳ Syncing leads from server...")

        def _worker():
            res = self.api_client.fetch_leads_sync(limit=250)
            if res.success and isinstance(res.data, list):
                normalized = []
                for idx, raw in enumerate(res.data):
                    assigned = raw.get("assignedTo")
                    rep_name = (
                        raw.get("assignedRep")
                        or raw.get("assignedToName")
                        or (assigned.get("name") if isinstance(assigned, dict) else None)
                        or "Unassigned"
                    )
                    val = raw.get("value") or raw.get("estimatedValue") or raw.get("budget") or "₹0"
                    normalized.append({
                        "id": str(raw.get("id") or f"lead-{idx}"),
                        "name": raw.get("name") or raw.get("fullName") or "Unnamed Lead",
                        "company": raw.get("company") or raw.get("companyName") or "—",
                        "email": raw.get("email") or "—",
                        "phone": raw.get("phone") or raw.get("mobile") or "—",
                        "status": str(raw.get("status") or "New Lead").replace("_", " ").title(),
                        "value": val if isinstance(val, str) else f"₹{int(float(val or 0)):,}",
                        "source": raw.get("source") or "Direct",
                        "priority": str(raw.get("priority") or "Medium").title(),
                        "city": raw.get("city") or "—",
                        "assignedRep": rep_name,
                    })
                self._signals.loaded.emit(normalized, True, "")
            else:
                self._signals.loaded.emit([], False, res.message or "Sync failed")

        threading.Thread(target=_worker, daemon=True).start()

    def _on_leads_loaded(self, leads: list, ok: bool, err: str):
        if ok:
            self.leads = leads
            self._populate_table()
            self.status_label.setText(f"✓ Synced {len(self.leads)} live leads from server")
        else:
            self.status_label.setText(f"⚠ Backend sync unavailable ({err}); showing cached leads")

    def _populate_table(self):
        self.table.setRowCount(len(self.leads))
        for row, lead in enumerate(self.leads):
            for col, key in enumerate(["name", "company", "email", "phone",
                                         "status", "value", "source",
                                         "priority", "city", "assignedRep"]):
                item = QTableWidgetItem(str(lead.get(key, "—")))
                item.setFont(QFont("Segoe UI", 10))
                if col == 0:
                    item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                    item.setForeground(QColor("#60A5FA"))
                    item.setData(Qt.ItemDataRole.UserRole, lead.get("id"))
                self.table.setItem(row, col, item)
        self.count_label.setText(f"{len(self.leads)} leads")
        self._on_filter()

    def _get_lead_at_row(self, row: int) -> Optional[dict]:
        if row < 0 or row >= self.table.rowCount():
            return None
        id_item = self.table.item(row, 0)
        lid = id_item.data(Qt.ItemDataRole.UserRole) if id_item else None
        if lid is not None:
            for l in self.leads:
                if str(l.get("id")) == str(lid):
                    return l
        if 0 <= row < len(self.leads):
            return self.leads[row]
        return None

    def _on_search(self, text):
        q = (text or "").lower().strip()
        for row in range(self.table.rowCount()):
            if not q:
                self.table.setRowHidden(row, False)
                continue
            vals = [
                (self.table.item(row, c).text().lower() if self.table.item(row, c) else "")
                for c in (0, 1, 2, 3)
            ]
            self.table.setRowHidden(row, not any(q in v for v in vals))
        self.status_label.setText(f"✓ Showing {self.table.rowCount()} leads")

    def _on_filter(self):
        status = self.status_filter.currentText().lower()
        priority = self.priority_filter.currentText().lower()
        for row in range(self.table.rowCount()):
            st_item = self.table.item(row, 4)
            pr_item = self.table.item(row, 7)
            st_val = st_item.text().lower() if st_item else ""
            pr_val = pr_item.text().lower() if pr_item else ""
            status_match = status == "all status" or st_val == status
            priority_match = priority == "all priority" or pr_val == priority
            self.table.setRowHidden(row, not (status_match and priority_match))

    def _show_context_menu(self, pos):
        menu = QMenu(self)
        menu.setStyleSheet("""
            QMenu {
                background: #1A2332;
                color: #E2E8F0;
                border: 1px solid #2A3A5C;
                border-radius: 8px;
            }
            QMenu::item:selected { background: #2A3A5C; }
        """)
        menu.addAction("✏️  Edit Lead", self._edit_selected)
        menu.addAction("📞  Log Call", self._log_call)
        menu.addAction("📋  Add Note", self._add_note)
        menu.addAction("📧  Send Email", self._send_email)
        menu.addAction("💬  WhatsApp", self._whatsapp_contact)
        menu.addSeparator()
        menu.addAction("🗑️  Delete", self._delete_selected)
        menu.exec(self.table.viewport().mapToGlobal(pos))

    def _show_add_lead_dialog(self):
        dlg = _LeadFormDialog("Add New Lead", self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            lead = dlg.get_data()
            lead["id"] = str(len(self.leads) + 1)
            if self.api_client and getattr(self.api_client, "is_live", False):
                res = self.api_client.create_lead_sync({
                    "name": lead.get("name"),
                    "company": lead.get("company"),
                    "email": lead.get("email"),
                    "phone": lead.get("phone"),
                    "status": str(lead.get("status", "NEW")).upper().replace(" ", "_"),
                    "source": lead.get("source"),
                    "city": lead.get("city"),
                })
                if res.success:
                    self.refresh()
                    self.status_label.setText(f"✓ Lead '{lead['name']}' saved to cloud")
                    return
            self.leads.insert(0, lead)
            self._populate_table()
            self.status_label.setText(f"✓ Lead '{lead['name']}' added successfully")

    def _edit_selected(self):
        row = self.table.currentRow()
        lead = self._get_lead_at_row(row)
        if not lead:
            return
        dlg = _LeadFormDialog("Edit Lead", self, lead)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            updated = dlg.get_data()
            updated["id"] = lead["id"]
            for i, item in enumerate(self.leads):
                if str(item.get("id")) == str(lead["id"]):
                    self.leads[i] = updated
                    break
            if self.api_client and getattr(self.api_client, "is_live", False):
                self.api_client.update_lead_sync(lead["id"], {
                    "name": updated.get("name"),
                    "company": updated.get("company"),
                    "email": updated.get("email"),
                    "phone": updated.get("phone"),
                    "status": str(updated.get("status", "NEW")).upper().replace(" ", "_"),
                })
            self._populate_table()

    def _delete_selected(self):
        rows = sorted(set(item.row() for item in self.table.selectedItems()), reverse=True)
        if not rows:
            return
        reply = QMessageBox.question(self, "Confirm Delete",
                                     f"Delete {len(rows)} selected lead(s)?",
                                     QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
        if reply == QMessageBox.StandardButton.Yes:
            target_ids = set()
            for row in rows:
                lead = self._get_lead_at_row(row)
                if lead and lead.get("id") is not None:
                    lid = str(lead["id"])
                    target_ids.add(lid)
                    if self.api_client and getattr(self.api_client, "is_live", False):
                        self.api_client.delete_lead_sync(lid)
            self.leads = [l for l in self.leads if str(l.get("id")) not in target_ids]
            self._populate_table()

    def _bulk_delete(self):
        self._delete_selected()

    def _log_call(self):
        row = self.table.currentRow()
        lead = self._get_lead_at_row(row)
        if not lead:
            return
        name = lead.get("name", "Lead")
        dlg = QDialog(self)
        dlg.setWindowTitle(f"📞 Log Call — {name}")
        dlg.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        dlg.setMinimumSize(420, 320)
        lay = QVBoxLayout(dlg)
        lay.setSpacing(10)
        lay.addWidget(QLabel("Call Disposition / Outcome:"))
        outcome_combo = QComboBox()
        outcome_combo.addItems(["Talked (Connected)", "Not Responding", "Busy", "Switched Off", "WhatsApp Chat"])
        lay.addWidget(outcome_combo)

        lay.addWidget(QLabel("Follow-up Channel (optional):"))
        channel_combo = QComboBox()
        channel_combo.addItems(["Call Callback", "WhatsApp", "Meeting", "Email", "None"])
        lay.addWidget(channel_combo)

        lay.addWidget(QLabel("Conversation Remarks:"))
        notes_edit = QTextEdit()
        notes_edit.setPlaceholderText("Summary of call / next step...")
        notes_edit.setFixedHeight(90)
        lay.addWidget(notes_edit)

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(dlg.accept)
        buttons.rejected.connect(dlg.reject)
        lay.addWidget(buttons)

        if dlg.exec() == QDialog.DialogCode.Accepted:
            outcome = outcome_combo.currentText()
            channel = channel_combo.currentText()
            note_txt = notes_edit.toPlainText().strip() or outcome
            if self.api_client and getattr(self.api_client, "is_live", False) and lead.get("id"):
                self.api_client.log_lead_call_sync(lead["id"], outcome.upper().replace(" ", "_"), note_txt)
                if channel != "None":
                    self.api_client.create_task_sync({
                        "leadId": lead["id"],
                        "purpose": f"{channel}: {name}",
                        "notes": note_txt,
                        "channel": channel.upper().replace(" ", "_"),
                        "dueAt": datetime.now().strftime("%Y-%m-%dT10:30:00.000Z"),
                    })
            self.status_label.setText(f"✓ Logged {outcome} for {name}")
            QMessageBox.information(self, "Log Call", f"✓ Call outcome '{outcome}' logged for {name}.")

    def _add_note(self):
        row = self.table.currentRow()
        lead = self._get_lead_at_row(row)
        if not lead:
            return
        dlg = QDialog(self)
        dlg.setWindowTitle(f"Add Note — {lead.get('name', 'Lead')}")
        dlg.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        dlg.setMinimumSize(400, 220)
        layout = QVBoxLayout(dlg)
        layout.addWidget(QLabel("Note:"))
        note_edit = QTextEdit()
        note_edit.setStyleSheet("background: #0D1117; color: #E2E8F0; border: 1px solid #2A3A5C;")
        layout.addWidget(note_edit)
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(dlg.accept)
        buttons.rejected.connect(dlg.reject)
        layout.addWidget(buttons)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            note_txt = note_edit.toPlainText().strip()
            if note_txt:
                if self.api_client and getattr(self.api_client, "is_live", False) and lead.get("id"):
                    self.api_client.add_lead_note_sync(lead["id"], note_txt)
                self.status_label.setText(f"✓ Note saved for {lead.get('name', 'Lead')}")

    def _send_email(self):
        row = self.table.currentRow()
        lead = self._get_lead_at_row(row)
        email = (lead or {}).get("email") or (self.table.item(row, 2).text() if row >= 0 and self.table.item(row, 2) else "")
        if email and email != "—":
            webbrowser.open(f"mailto:{email}")

    def _whatsapp_contact(self):
        row = self.table.currentRow()
        lead = self._get_lead_at_row(row)
        phone = (lead or {}).get("phone") or (self.table.item(row, 3).text() if row >= 0 and self.table.item(row, 3) else "")
        clean = str(phone).replace(" ", "").replace("-", "")
        if clean and clean != "—":
            webbrowser.open(f"https://wa.me/{clean}")

    def _on_cell_double_click(self, row, col):
        self._edit_selected()

    def _show_import_dialog(self):
        dlg = _ImportDialog(self)
        if dlg.exec() == QDialog.DialogCode.Accepted and getattr(dlg, "imported_leads", None):
            count = 0
            for item in dlg.imported_leads:
                item["id"] = f"imp-{len(self.leads) + count + 1}"
                if self.api_client and getattr(self.api_client, "is_live", False):
                    self.api_client.create_lead_sync({
                        "name": item.get("name"),
                        "company": item.get("company"),
                        "email": item.get("email"),
                        "phone": item.get("phone"),
                        "status": str(item.get("status", "NEW")).upper().replace(" ", "_"),
                        "source": item.get("source") or "CSV Import",
                    })
                self.leads.insert(0, item)
                count += 1
            self._populate_table()
            self.status_label.setText(f"✓ Imported {count} leads")

    def _show_column_settings(self):
        dlg = QDialog(self)
        dlg.setWindowTitle("Column Visibility")
        dlg.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        dlg.setMinimumWidth(300)
        lay = QVBoxLayout(dlg)
        lay.addWidget(QLabel("Select visible table columns:"))
        checks = []
        for idx, col_name in enumerate(self.COLUMNS):
            cb = QCheckBox(col_name)
            cb.setChecked(not self.table.isColumnHidden(idx))
            lay.addWidget(cb)
            checks.append((idx, cb))
        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok | QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(dlg.accept)
        buttons.rejected.connect(dlg.reject)
        lay.addWidget(buttons)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            for idx, cb in checks:
                self.table.setColumnHidden(idx, not cb.isChecked())

    def _export_csv(self):
        path, _ = QFileDialog.getSaveFileName(self, "Export Leads", "leads_export.csv",
                                               "CSV Files (*.csv)")
        if not path:
            return
        with open(path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=self.COLUMNS)
            writer.writeheader()
            for lead in self.leads:
                writer.writerow({k: lead.get(k.lower().replace(" ", ""), "") for k in self.COLUMNS})
        QMessageBox.information(self, "Export Complete", f"Exported {len(self.leads)} leads to:\n{path}")


class _LeadFormDialog(QDialog):
    """Add/Edit lead form dialog."""
    def __init__(self, title: str, parent=None, data: dict = None):
        super().__init__(parent)
        self.setWindowTitle(title)
        self.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        self.setMinimumSize(480, 520)
        self._data = data or {}
        self._build_ui()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setSpacing(12)

        fields = [
            ("Name *", "name"),
            ("Company", "company"),
            ("Email", "email"),
            ("Phone", "phone"),
            ("City", "city"),
            ("Source", "source"),
            ("Assigned Rep", "assignedRep"),
        ]
        self.inputs = {}
        for label, key in fields:
            row = QHBoxLayout()
            lbl = QLabel(label)
            lbl.setFont(QFont("Segoe UI", 10))
            lbl.setFixedWidth(120)
            lbl.setStyleSheet("color: #94A3B8;")
            row.addWidget(lbl)
            le = QLineEdit()
            le.setFont(QFont("Segoe UI", 10))
            le.setStyleSheet("""
                QLineEdit {
                    background: #0D1117;
                    color: #E2E8F0;
                    border: 1px solid #2A3A5C;
                    border-radius: 6px;
                    padding: 6px 10px;
                }
                QLineEdit:focus { border-color: #3B82F6; }
            """)
            if key in self._data:
                le.setText(str(self._data[key]))
            row.addWidget(le)
            self.inputs[key] = le
            layout.addLayout(row)

        # Status dropdown
        status_row = QHBoxLayout()
        status_lbl = QLabel("Status")
        status_lbl.setFont(QFont("Segoe UI", 10))
        status_lbl.setFixedWidth(120)
        status_lbl.setStyleSheet("color: #94A3B8;")
        status_row.addWidget(status_lbl)
        self.status_combo = QComboBox()
        self.status_combo.addItems(["New Lead", "Qualified", "Prospecting", "Proposal",
                                     "Negotiation", "Follow Up", "Closed Won", "Closed Lost"])
        self.status_combo.setFont(QFont("Segoe UI", 10))
        self.status_combo.setStyleSheet(self.inputs["name"].styleSheet())
        if "status" in self._data:
            self.status_combo.setCurrentText(self._data["status"])
        status_row.addWidget(self.status_combo)
        layout.addLayout(status_row)

        # Priority dropdown
        prio_row = QHBoxLayout()
        prio_lbl = QLabel("Priority")
        prio_lbl.setFont(QFont("Segoe UI", 10))
        prio_lbl.setFixedWidth(120)
        prio_lbl.setStyleSheet("color: #94A3B8;")
        prio_row.addWidget(prio_lbl)
        self.prio_combo = QComboBox()
        self.prio_combo.addItems(["High", "Medium", "Low"])
        self.prio_combo.setFont(QFont("Segoe UI", 10))
        self.prio_combo.setStyleSheet(self.inputs["name"].styleSheet())
        if "priority" in self._data:
            self.prio_combo.setCurrentText(self._data["priority"])
        prio_row.addWidget(self.prio_combo)
        layout.addLayout(prio_row)

        # Value
        val_row = QHBoxLayout()
        val_lbl = QLabel("Est. Value")
        val_lbl.setFont(QFont("Segoe UI", 10))
        val_lbl.setFixedWidth(120)
        val_lbl.setStyleSheet("color: #94A3B8;")
        val_row.addWidget(val_lbl)
        self.value_input = QLineEdit()
        self.value_input.setFont(QFont("Segoe UI", 10))
        self.value_input.setStyleSheet(self.inputs["name"].styleSheet())
        if "value" in self._data:
            self.value_input.setText(self._data["value"])
        val_row.addWidget(self.value_input)
        layout.addLayout(val_row)

        layout.addStretch()

        buttons = QDialogButtonBox(QDialogButtonBox.StandardButton.Ok |
                                    QDialogButtonBox.StandardButton.Cancel)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        buttons.setStyleSheet("""
            QPushButton {
                background: #3B82F6;
                color: white;
                border: none;
                border-radius: 6px;
                padding: 8px 20px;
            }
            QPushButton:hover { background: #2563EB; }
        """)
        layout.addWidget(buttons)

    def get_data(self) -> dict:
        return {
            "name": self.inputs["name"].text(),
            "company": self.inputs["company"].text(),
            "email": self.inputs["email"].text(),
            "phone": self.inputs["phone"].text(),
            "status": self.status_combo.currentText(),
            "priority": self.prio_combo.currentText(),
            "value": self.value_input.text(),
            "source": self.inputs["source"].text(),
            "city": self.inputs["city"].text(),
            "assignedRep": self.inputs["assignedRep"].text(),
        }


class _ImportDialog(QDialog):
    """CSV/Excel import dialog."""
    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWindowTitle("Import Leads")
        self.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        self.setMinimumSize(500, 360)
        self.imported_leads = []
        self._build_ui()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setSpacing(16)

        title = QLabel("📥  Import Leads")
        title.setFont(QFont("Segoe UI", 14, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9;")
        layout.addWidget(title)

        info = QLabel("Import leads from CSV, Excel, or Google Sheets.")
        info.setFont(QFont("Segoe UI", 10))
        info.setStyleSheet("color: #94A3B8;")
        layout.addWidget(info)

        options = [
            ("📄  CSV File (.csv)", "csv"),
            ("📊  Excel File (.xlsx)", "xlsx"),
            ("📑  Google Sheets URL", "gsheets"),
        ]
        for label, mode in options:
            btn = QPushButton(label)
            btn.setFont(QFont("Segoe UI", 10))
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setStyleSheet("""
                QPushButton {
                    background: #1A2332;
                    color: #E2E8F0;
                    border: 1px solid #2A3A5C;
                    border-radius: 8px;
                    padding: 12px 16px;
                    text-align: left;
                }
                QPushButton:hover { background: #2A3A5C; border-color: #3B82F6; }
            """)
            btn.clicked.connect(lambda _, m=mode: self._import_mode(m))
            layout.addWidget(btn)

        layout.addStretch()

        cancel = QDialogButtonBox(QDialogButtonBox.StandardButton.Cancel)
        cancel.rejected.connect(self.reject)
        cancel.setStandardButtons(QDialogButtonBox.StandardButton.Cancel)
        cancel.setStyleSheet("QPushButton { background: transparent; color: #94A3B8; border: 1px solid #2A3A5C; border-radius: 6px; padding: 8px 16px; }")
        layout.addWidget(cancel)

    def _import_mode(self, mode: str):
        if mode == "csv":
            path, _ = QFileDialog.getOpenFileName(self, "Select CSV File", "", "CSV Files (*.csv)")
            if not path:
                return
            try:
                with open(path, "r", encoding="utf-8-sig", newline="") as f:
                    reader = csv.DictReader(f)
                    parsed = []
                    for row in reader:
                        norm = {str(k).strip().lower(): str(v or "").strip() for k, v in row.items() if k}
                        name = norm.get("name") or norm.get("lead name") or norm.get("client") or norm.get("full name") or ""
                        phone = norm.get("phone") or norm.get("mobile") or norm.get("contact") or ""
                        if not name and not phone:
                            continue
                        parsed.append({
                            "name": name or "Imported Lead",
                            "company": norm.get("company") or norm.get("organization") or "—",
                            "email": norm.get("email") or "—",
                            "phone": phone or "—",
                            "status": norm.get("status") or "New Lead",
                            "value": norm.get("value") or norm.get("budget") or "₹0",
                            "source": norm.get("source") or "CSV Import",
                            "priority": norm.get("priority") or "Medium",
                            "city": norm.get("city") or "—",
                            "assignedRep": norm.get("assigned rep") or norm.get("rep") or "Unassigned",
                        })
                self.imported_leads = parsed
                QMessageBox.information(self, "CSV Import", f"Loaded {len(parsed)} leads from:\n{os.path.basename(path)}")
                self.accept()
            except Exception as exc:
                QMessageBox.warning(self, "CSV Import Error", f"Failed to parse CSV: {exc}")
        elif mode == "xlsx":
            path, _ = QFileDialog.getOpenFileName(self, "Select Excel File", "", "Excel Files (*.xlsx *.xls)")
            if path:
                QMessageBox.information(self, "Excel Import", f"Selected: {path}\nPlease export as .csv for direct grid ingestion.")
                self.accept()
        elif mode == "gsheets":
            url, ok = QInputDialog.getText(self, "Google Sheets URL", "Paste Google Sheets CSV export URL:")
            if ok and url:
                self.accept()

"""
views_quotations.py — DAS CRM Quotations View
Quotation management with full create/edit/details workflow.
"""
from PyQt6.QtCore import Qt, pyqtSignal, QObject, QMarginsF
from PyQt6.QtGui import QFont, QColor, QPdfWriter, QTextDocument, QPageLayout, QPageSize
from PyQt6.QtWidgets import (QWidget, QVBoxLayout, QHBoxLayout, QLabel,
                              QFrame, QPushButton, QScrollArea, QTableWidget,
                              QTableWidgetItem, QHeaderView, QAbstractItemView,
                              QLineEdit, QComboBox, QMessageBox, QDialog,
                              QDialogButtonBox, QTabWidget, QTextEdit, QFileDialog)
import threading
import urllib.parse
import webbrowser


class _QuotesSignals(QObject):
    loaded = pyqtSignal(list)


def _parse_q_amt(val) -> int:
    try:
        return int(float(str(val or "0").replace("₹", "").replace("$", "").replace(",", "").strip() or 0))
    except ValueError:
        return 0


class QuotationsView(QFrame):
    """Quotations management view."""
    refreshed = pyqtSignal()

    SAMPLE_QUOTATIONS = [
        {"id": "Q-2026-001", "party": "TechCorp India", "subject": "CRM Enterprise License",
         "date": "30 Aug 2026", "valid": "29 Sep 2026", "amount": "₹2,56,650", "status": "Sent"},
        {"id": "Q-2026-002", "party": "Innovate Solutions", "subject": "Call Automation Bot Package",
         "date": "28 Aug 2026", "valid": "27 Sep 2026", "amount": "₹3,12,000", "status": "Draft"},
        {"id": "Q-2026-003", "party": "Apex Global", "subject": "Multi-Tenant SLA Agreement",
         "date": "25 Aug 2026", "valid": "24 Sep 2026", "amount": "₹5,40,000", "status": "Accepted"},
        {"id": "Q-2026-004", "party": "NexGen Finance", "subject": "Analytics Dashboard Pro",
         "date": "22 Aug 2026", "valid": "21 Sep 2026", "amount": "₹1,89,000", "status": "Sent"},
        {"id": "Q-2026-005", "party": "Quantum Retail", "subject": "CRM Standard + Integration",
         "date": "18 Aug 2026", "valid": "17 Sep 2026", "amount": "₹2,20,000", "status": "Rejected"},
        {"id": "Q-2026-006", "party": "Zenith Logistics", "subject": "Fleet Tracker Integration",
         "date": "15 Aug 2026", "valid": "14 Sep 2026", "amount": "₹98,000", "status": "Accepted"},
    ]

    STATUS_COLORS = {
        "Draft": "#64748B",
        "Sent": "#3B82F6",
        "Accepted": "#22C55E",
        "Rejected": "#EF4444",
        "Expired": "#F59E0B",
        "Invoiced": "#A855F7",
    }

    def __init__(self, api_client=None, sync_engine=None, parent=None):
        super().__init__(parent)
        self.api_client = api_client
        self.sync_engine = sync_engine
        self._signals = _QuotesSignals()
        self._signals.loaded.connect(self._on_quotes_loaded)
        self.quotations = list(self.SAMPLE_QUOTATIONS)
        self._setup_ui()
        self._populate_table()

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

        title = QLabel("📋  Quotations")
        title.setFont(QFont("Segoe UI", 16, QFont.Weight.Bold))
        title.setStyleSheet("color: #F1F5F9; background: transparent;")
        hl.addWidget(title)

        hl.addStretch()

        self.count_lbl = QLabel(f"{len(self.quotations)} quotations")
        self.count_lbl.setFont(QFont("Segoe UI", 11))
        self.count_lbl.setStyleSheet("color: #94A3B8; background: transparent;")
        hl.addWidget(self.count_lbl)

        hl.addSpacing(8)

        for icon, label, action in [
            ("📥", "Import", "import"),
            ("📤", "Export", "export"),
        ]:
            btn = QPushButton(f"{icon}  {label}")
            btn.setFont(QFont("Segoe UI", 10))
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setStyleSheet("""
                QPushButton {
                    background: transparent; color: #94A3B8;
                    border: 1px solid #2A3A5C; border-radius: 6px;
                    padding: 6px 12px;
                }
                QPushButton:hover { background: rgba(255,255,255,0.06); color: #E2E8F0; }
            """)
            btn.clicked.connect(lambda _, a=action: self._toolbar_action(a))
            hl.addWidget(btn)

        create_btn = QPushButton("➕  Create Quotation")
        create_btn.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        create_btn.setCursor(Qt.CursorShape.PointingHandCursor)
        create_btn.setStyleSheet("""
            QPushButton { background: #3B82F6; color: white; border: none; border-radius: 6px; padding: 6px 16px; }
            QPushButton:hover { background: #2563EB; }
        """)
        create_btn.clicked.connect(self._create_quotation)
        hl.addWidget(create_btn)
        layout.addWidget(header)

        # Filters
        filter_bar = QFrame()
        filter_bar.setFixedHeight(48)
        filter_bar.setStyleSheet("background: #0D1117; border-bottom: 1px solid #1E2A3C;")
        fl = QHBoxLayout(filter_bar)
        fl.setContentsMargins(24, 0, 24, 0)

        self.search = QLineEdit()
        self.search.setPlaceholderText("🔍  Search quotations...")
        self.search.setFont(QFont("Segoe UI", 10))
        self.search.setFixedWidth(240)
        self.search.setStyleSheet("""
            QLineEdit { background: #1A2332; color: #E2E8F0; border: 1px solid #2A3A5C; border-radius: 6px; padding: 6px 12px; }
            QLineEdit:focus { border-color: #3B82F6; }
        """)
        self.search.textChanged.connect(self._on_search)
        fl.addWidget(self.search)

        fl.addSpacing(8)

        self.status_filter = QComboBox()
        self.status_filter.addItems(["All Status", "Draft", "Sent", "Accepted", "Rejected", "Expired", "Invoiced"])
        self.status_filter.setFont(QFont("Segoe UI", 10))
        self.status_filter.setFixedWidth(140)
        self.status_filter.setStyleSheet("""
            QComboBox { background: #1A2332; color: #E2E8F0; border: 1px solid #2A3A5C; border-radius: 6px; padding: 6px 10px; }
            QComboBox::drop-down { border: none; }
            QComboBox QAbstractItemView { background: #1A2332; color: #E2E8F0; border: 1px solid #2A3A5C; selection-background-color: #2A3A5C; }
        """)
        self.status_filter.currentIndexChanged.connect(self._on_filter)
        fl.addWidget(self.status_filter)

        fl.addStretch()
        layout.addWidget(filter_bar)

        # Table
        self.table = QTableWidget()
        self.table.setColumnCount(7)
        self.table.setHorizontalHeaderLabels(["Quote #", "Party / Client", "Subject", "Date", "Valid Until", "Amount", "Status"])
        self.table.horizontalHeader().setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
        self.table.horizontalHeader().setStyleSheet("""
            QHeaderView::section {
                background: #1A2332; color: #94A3B8; padding: 8px 12px;
                border: none; border-bottom: 2px solid #2A3A5C; border-right: 1px solid #1E2A3C;
            }
        """)
        self.table.horizontalHeader().setSectionResizeMode(QHeaderView.ResizeMode.Interactive)
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.verticalHeader().setVisible(False)
        self.table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.table.setAlternatingRowColors(True)
        self.table.setShowGrid(False)
        self.table.setFont(QFont("Segoe UI", 10))
        self.table.setStyleSheet("""
            QTableWidget {
                background: #0D1117; alternate-background-color: #111827; color: #E2E8F0;
                border: none; gridline-color: #1E2A3C; selection-background-color: #1E3A5C;
            }
            QTableWidget::item { padding: 8px 12px; border-bottom: 1px solid #1E2A3C; }
            QTableWidget::item:selected { background: #1E3A5C; }
            QScrollBar:vertical { background: #1A2332; width: 8px; border-radius: 4px; }
            QScrollBar::handle { background: #2A3A5C; border-radius: 4px; }
            QScrollBar::add-line, QScrollBar::sub-line { height: 0px; }
        """)
        self.table.cellDoubleClicked.connect(self._show_details)
        self.table.setContextMenuPolicy(Qt.ContextMenuPolicy.CustomContextMenu)
        self.table.customContextMenuRequested.connect(self._show_context_menu)
        layout.addWidget(self.table)

        # Status bar
        status_bar = QFrame()
        status_bar.setFixedHeight(32)
        status_bar.setStyleSheet("background: #0D1117; border-top: 1px solid #1E2A3C;")
        sl = QHBoxLayout(status_bar)
        sl.setContentsMargins(24, 0, 24, 0)
        total = sum(int(q["amount"].replace("₹", "").replace(",", "")) for q in self.quotations)
        self.status_lbl = QLabel(f"✓ {len(self.quotations)} quotations · Total: ₹{total:,}")
        self.status_lbl.setFont(QFont("Segoe UI", 9))
        self.status_lbl.setStyleSheet("color: #64748B; background: transparent;")
        sl.addWidget(self.status_lbl)
        sl.addStretch()
        layout.addWidget(status_bar)

    def refresh(self):
        self.refreshed.emit()
        if not self.api_client or not getattr(self.api_client, "is_live", False):
            return

        def _worker():
            res = self.api_client.fetch_quotations_sync()
            if res.success and isinstance(res.data, list):
                normalized = []
                for idx, q in enumerate(res.data):
                    amt = q.get("totalAmount") or q.get("total") or q.get("amount") or 0
                    normalized.append({
                        "id": str(q.get("quotationNumber") or q.get("quoteNumber") or q.get("id") or f"QT-{idx+1}"),
                        "party": q.get("partyName") or q.get("clientName") or (q.get("lead", {}) or {}).get("name") or "Client",
                        "subject": q.get("subject") or q.get("title") or "Quotation",
                        "date": str(q.get("issueDate") or q.get("createdAt") or "")[:10] or "—",
                        "valid": str(q.get("validUntil") or "")[:10] or "—",
                        "amount": amt if isinstance(amt, str) and "₹" in amt else f"₹{_parse_q_amt(amt):,}",
                        "status": str(q.get("status") or "Draft").replace("_", " ").title(),
                    })
                self._signals.loaded.emit(normalized)

        threading.Thread(target=_worker, daemon=True).start()

    def _on_quotes_loaded(self, quotes: list):
        self.quotations = quotes
        self._populate_table()

    def _populate_table(self):
        self.table.setRowCount(len(self.quotations))
        for row, q in enumerate(self.quotations):
            data = [q["id"], q["party"], q["subject"], q["date"], q["valid"], q["amount"], q["status"]]
            for col, val in enumerate(data):
                item = QTableWidgetItem(str(val))
                item.setFont(QFont("Segoe UI", 10))
                if col == 0:
                    item.setFont(QFont("Segoe UI", 10, QFont.Weight.Bold))
                    item.setForeground(QColor("#60A5FA"))
                if col == 6:
                    color = self.STATUS_COLORS.get(str(val).title(), "#64748B")
                    item.setForeground(QColor(color))
                self.table.setItem(row, col, item)
        self.count_lbl.setText(f"{len(self.quotations)} quotations")
        total = sum(_parse_q_amt(q.get("amount", 0)) for q in self.quotations)
        self.status_lbl.setText(f"✓ {len(self.quotations)} quotations · Total: ₹{total:,}")

    def _on_search(self, text):
        q = (text or "").lower().strip()
        for row in range(self.table.rowCount()):
            if not q:
                self.table.setRowHidden(row, False)
                continue
            match = any(
                self.table.item(row, c) and q in self.table.item(row, c).text().lower()
                for c in range(self.table.columnCount())
            )
            self.table.setRowHidden(row, not match)

    def _on_filter(self):
        status = self.status_filter.currentText().lower()
        for row in range(self.table.rowCount()):
            item = self.table.item(row, 6)
            match = status == "all status" or (item and item.text().lower() == status)
            self.table.setRowHidden(row, not match)

    def _toolbar_action(self, action: str):
        if action == "import":
            path, _ = QFileDialog.getOpenFileName(self, "Import Quotations CSV", "", "CSV Files (*.csv)")
            if path:
                import csv
                try:
                    with open(path, "r", encoding="utf-8-sig", newline="") as f:
                        added = 0
                        for row in csv.DictReader(f):
                            norm = {str(k).strip().lower(): str(v or "").strip() for k, v in row.items() if k}
                            self.quotations.insert(0, {
                                "id": norm.get("quote #") or norm.get("id") or f"QT-{len(self.quotations)+1}",
                                "party": norm.get("party") or norm.get("client") or "Client",
                                "subject": norm.get("subject") or "Quotation",
                                "date": norm.get("date") or "—",
                                "valid": norm.get("valid until") or norm.get("valid") or "—",
                                "amount": norm.get("amount") or "₹0",
                                "status": norm.get("status") or "Draft",
                            })
                            added += 1
                    self._populate_table()
                    QMessageBox.information(self, "Import Complete", f"Imported {added} quotation(s).")
                except Exception as exc:
                    QMessageBox.warning(self, "Import Error", f"Could not parse CSV: {exc}")
        elif action == "export":
            row = self.table.currentRow()
            if row >= 0:
                self._export_quote_pdf(self.quotations[row])
            else:
                path, _ = QFileDialog.getSaveFileName(self, "Export Quotations CSV", "quotations.csv", "CSV Files (*.csv)")
                if path:
                    import csv
                    with open(path, "w", newline="", encoding="utf-8") as f:
                        w = csv.writer(f)
                        w.writerow(["Quote #", "Party", "Subject", "Date", "Valid Until", "Amount", "Status"])
                        for q in self.quotations:
                            w.writerow([q["id"], q["party"], q["subject"], q["date"], q["valid"], q["amount"], q["status"]])
                    QMessageBox.information(self, "Exported", f"Exported {len(self.quotations)} quotations to:\n{path}")

    def _create_quotation(self):
        from .views_create_quotation import CreateQuotationDialog
        dlg = CreateQuotationDialog(self)
        if dlg.exec() == QDialog.DialogCode.Accepted:
            qdata = dlg.get_quotation_data()
            if self.api_client and getattr(self.api_client, "is_live", False):
                self.api_client.create_quotation_sync({
                    "quotationNumber": qdata["id"],
                    "clientName": qdata["party"],
                    "subject": qdata["subject"],
                    "totalAmount": qdata.get("numericTotal", 0),
                    "status": "DRAFT",
                    "notes": qdata.get("notes", ""),
                })
            self.quotations.insert(0, qdata)
            self._populate_table()

    def _export_quote_pdf(self, q: dict):
        path, _ = QFileDialog.getSaveFileName(self, "Export Quotation PDF", f"{q.get('id', 'quotation')}.pdf", "PDF Files (*.pdf)")
        if not path:
            return
        items = q.get("line_items") or []
        rows_html = "".join(
            f"<tr><td>{i.get('product', '')}</td><td>{i.get('description', '')}</td><td>{i.get('qty', '1')}</td><td>{i.get('rate', '')}</td><td>{i.get('amount', '')}</td></tr>"
            for i in items
        ) or f"<tr><td>{q.get('subject', 'Quotation')}</td><td>—</td><td>1</td><td>{q.get('amount', '')}</td><td>{q.get('amount', '')}</td></tr>"
        html = (
            f"<h2>DAS CRM — Quotation {q.get('id', '')}</h2>"
            f"<p><b>Party:</b> {q.get('party', '')} &nbsp;|&nbsp; <b>Status:</b> {q.get('status', '')}</p>"
            f"<p><b>Subject:</b> {q.get('subject', '')}</p>"
            f"<p><b>Date:</b> {q.get('date', '')} &nbsp;|&nbsp; <b>Valid Until:</b> {q.get('valid', '')}</p>"
            f"<table border='1' cellspacing='0' cellpadding='6' width='100%'>"
            f"<tr><th>Product</th><th>Description</th><th>Qty</th><th>Rate</th><th>Amount</th></tr>{rows_html}</table>"
            f"<h3>Total Amount: {q.get('amount', '')}</h3>"
        )
        writer = QPdfWriter(path)
        writer.setPageLayout(QPageLayout(QPageSize(QPageSize.PageSizeId.A4), QPageLayout.Orientation.Portrait, QMarginsF(14, 14, 14, 14)))
        doc = QTextDocument()
        doc.setHtml(html)
        doc.print(writer)
        QMessageBox.information(self, "PDF Saved", f"Quotation PDF exported to:\n{path}")

    def _show_details(self, row, col):
        q = self.quotations[row]
        dlg = _QuotationDetailsDialog(q, self)
        dlg.exec()

    def _show_context_menu(self, pos):
        menu = QMenu(self)
        menu.setStyleSheet("""
            QMenu { background: #1A2332; color: #E2E8F0; border: 1px solid #2A3A5C; border-radius: 8px; }
            QMenu::item:selected { background: #2A3A5C; }
        """)
        menu.addAction("👁️  View Details", self._view_selected)
        menu.addAction("✏️  Edit", self._edit_selected)
        menu.addAction("📄  Generate PDF", self._generate_pdf)
        menu.addAction("📧  Email to Client", self._email_quote)
        menu.addAction("📱  WhatsApp", self._whatsapp_quote)
        menu.addSeparator()
        menu.addAction("📋  Duplicate", self._duplicate)
        menu.addAction("🗑️  Delete", self._delete_selected)
        menu.exec(self.table.viewport().mapToGlobal(pos))

    def _view_selected(self):
        row = self.table.currentRow()
        if row >= 0:
            self._show_details(row, 0)

    def _edit_selected(self):
        row = self.table.currentRow()
        if not (0 <= row < len(self.quotations)):
            return
        from .views_create_quotation import CreateQuotationDialog
        dlg = CreateQuotationDialog(self, quotation_data=self.quotations[row])
        if dlg.exec() == QDialog.DialogCode.Accepted:
            self.quotations[row] = dlg.get_quotation_data()
            self._populate_table()

    def _generate_pdf(self):
        row = self.table.currentRow()
        if 0 <= row < len(self.quotations):
            self._export_quote_pdf(self.quotations[row])

    def _email_quote(self):
        row = self.table.currentRow()
        if 0 <= row < len(self.quotations):
            q = self.quotations[row]
            subj = urllib.parse.quote(f"Quotation {q['id']} — {q['subject']}")
            body = urllib.parse.quote(f"Hello {q['party']},\n\nPlease find your quotation {q['id']} for {q['subject']}.\nTotal Amount: {q['amount']}\nValid Until: {q['valid']}")
            webbrowser.open(f"mailto:?subject={subj}&body={body}")

    def _whatsapp_quote(self):
        row = self.table.currentRow()
        if 0 <= row < len(self.quotations):
            q = self.quotations[row]
            msg = urllib.parse.quote(f"Hello {q['party']}, here is your quotation {q['id']} ({q['subject']}) totaling {q['amount']}, valid until {q['valid']}.")
            webbrowser.open(f"https://wa.me/?text={msg}")

    def _duplicate(self):
        row = self.table.currentRow()
        if 0 <= row < len(self.quotations):
            src = dict(self.quotations[row])
            src["id"] = f"{src['id']}-COPY"
            src["status"] = "Draft"
            self.quotations.insert(row + 1, src)
            self._populate_table()

    def _delete_selected(self):
        row = self.table.currentRow()
        if row >= 0:
            reply = QMessageBox.question(self, "Delete",
                                        f"Delete quotation {self.quotations[row]['id']}?",
                                        QMessageBox.StandardButton.Yes | QMessageBox.StandardButton.No)
            if reply == QMessageBox.StandardButton.Yes:
                self.quotations.pop(row)
                self._populate_table()


class _QuotationDetailsDialog(QDialog):
    """Show full quotation details."""
    def __init__(self, quotation: dict, parent=None):
        super().__init__(parent)
        self.quotation = quotation
        qid = quotation.get("id", "QT-000")
        self.setWindowTitle(f"📋  {qid}")
        self.setStyleSheet("background: #1A2332; color: #E2E8F0;")
        self.setMinimumSize(700, 550)
        self._build_ui()

    def _build_ui(self):
        layout = QVBoxLayout(self)
        layout.setSpacing(16)

        qid = self.quotation.get("id", "QT-000")
        subject = self.quotation.get("subject", self.quotation.get("title", "Quotation"))
        party = self.quotation.get("party", self.quotation.get("client_name", self.quotation.get("company", "—")))
        date = self.quotation.get("date", self.quotation.get("created_at", "—"))
        valid = self.quotation.get("valid", self.quotation.get("valid_until", "—"))
        amount = self.quotation.get("amount", self.quotation.get("total", "—"))
        status = self.quotation.get("status", "DRAFT")

        # Header
        header = QLabel(f"<span style='color:#60A5FA;font-size:16px;font-weight:bold'>{qid}</span><br>"
                         f"<span style='color:#94A3B8'>{subject}</span>")
        layout.addWidget(header)

        # Details grid
        details = [
            ("Party", party),
            ("Date", date),
            ("Valid Until", valid),
            ("Amount", amount),
            ("Status", status),
        ]
        for label, value in details:
            row = QHBoxLayout()
            lbl = QLabel(f"<span style='color:#64748B'>{label}:</span>")
            lbl.setFont(QFont("Segoe UI", 10))
            row.addWidget(lbl)
            row.addWidget(QLabel(f"<span style='color:#E2E8F0'>{value}</span>"))
            row.addStretch()
            layout.addLayout(row)

        # Line items
        items_frame = QFrame()
        items_frame.setStyleSheet("background: #0D1117; border-radius: 8px; padding: 8px;")
        il = QVBoxLayout(items_frame)
        il.addWidget(QLabel("📦  Line Items"))
        items_table = QTableWidget()
        items_table.setColumnCount(5)
        items_table.setHorizontalHeaderLabels(["Product", "Description", "Qty", "Rate", "Amount"])
        items_table.horizontalHeader().setFont(QFont("Segoe UI", 9, QFont.Weight.Bold))
        items_table.horizontalHeader().setStyleSheet("background: #1A2332; color: #94A3B8; padding: 4px;")
        items_table.verticalHeader().setVisible(False)
        items_table.setFont(QFont("Segoe UI", 9))
        items_table.setStyleSheet("background: transparent; color: #E2E8F0; border: none;")
        items_table.setShowGrid(False)
        raw_items = self.quotation.get("line_items") or []
        if raw_items:
            rows = [
                (
                    str(it.get("product") or it.get("name") or "Item"),
                    str(it.get("description") or "—"),
                    str(it.get("qty") or "1"),
                    str(it.get("rate") or "—"),
                    str(it.get("amount") or "—"),
                )
                for it in raw_items
            ]
        else:
            rows = [(str(subject), "Quotation item", "1", str(amount), str(amount))]
        items_table.setRowCount(len(rows))
        for row, data in enumerate(rows):
            for col, val in enumerate(data):
                items_table.setItem(row, col, QTableWidgetItem(val))
        il.addWidget(items_table)
        layout.addWidget(items_frame)

        # Actions
        actions = QHBoxLayout()
        actions.addStretch()
        for label, icon, action_cb in [
            ("Email", "📧", lambda: webbrowser.open(f"mailto:?subject={urllib.parse.quote(str(qid))}")),
            ("WhatsApp", "📱", lambda: webbrowser.open(f"https://wa.me/?text={urllib.parse.quote(f'Quotation {qid}: {subject} ({amount})')}")),
            ("PDF", "📄", lambda: self.parent()._export_quote_pdf(self.quotation) if hasattr(self.parent(), "_export_quote_pdf") else None),
        ]:
            btn = QPushButton(f"{icon}  {label}")
            btn.setFont(QFont("Segoe UI", 10))
            btn.setCursor(Qt.CursorShape.PointingHandCursor)
            btn.setStyleSheet("""
                QPushButton { background: #2A3A5C; color: #E2E8F0; border: none; border-radius: 6px; padding: 8px 16px; }
                QPushButton:hover { background: #3A4A6C; }
            """)
            btn.clicked.connect(action_cb)
            actions.addWidget(btn)
        layout.addLayout(actions)

        close = QDialogButtonBox(QDialogButtonBox.StandardButton.Close)
        close.rejected.connect(self.reject)
        layout.addWidget(close)

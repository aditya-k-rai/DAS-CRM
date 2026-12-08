"""
api_client.py — DAS CRM Windows
Enhanced API Client with Backend Sync, Error Handling, and Real-time Updates
"""

import os
import asyncio
import json
from typing import Optional, Dict, Any, List
from dataclasses import dataclass
from datetime import datetime
import httpx

# ─────────────────────────────────────────────────────────────────────────────────────
# API RESPONSE MODELS
# ─────────────────────────────────────────────────────────────────────────────────────

@dataclass
class ApiResponse:
    """Standard API response wrapper"""
    success: bool
    data: Any = None
    message: str = ""
    errors: List[str] = None
    timestamp: str = ""

@dataclass
class SyncStatus:
    """Sync status indicator"""
    isSyncing: bool = False
    lastSyncedAt: Optional[str] = None
    syncProgress: int = 0  # 0-100
    pendingChanges: int = 0
    syncError: Optional[str] = None

@dataclass
class ValidationError:
    """Form field validation error"""
    field: str
    message: str
    code: str = "VALIDATION_ERROR"

# ─────────────────────────────────────────────────────────────────────────────────────
# API CLIENT WITH BACKEND INTEGRATION
# ─────────────────────────────────────────────────────────────────────────────────────

class DASCRMApiClient:
    """Enhanced API client with sync, validation, and error handling"""

    def __init__(self, base_url: str = None, timeout: int = 30):
        if not base_url:
            base_url = os.environ.get("DASCRM_API_BASE_URL", "https://dascrm-backend.onrender.com/api/v1")
        if not base_url.endswith("/api") and "/api" not in base_url:
            base_url = f"{base_url.rstrip('/')}/api/v1"
        self.base_url = base_url
        self.timeout = timeout
        self.client = httpx.AsyncClient(base_url=base_url, timeout=timeout)
        self.auth_token: Optional[str] = os.environ.get("DASCRM_API_TOKEN")
        self.sync_status = SyncStatus()
        self.validation_errors: Dict[str, ValidationError] = {}

    @property
    def is_live(self) -> bool:
        """True when authenticated with a non-offline backend JWT."""
        tok = (self.auth_token or "").strip()
        if not tok:
            return False
        lower = tok.lower()
        return not (
            lower.startswith("demo_")
            or lower.startswith("offline_")
            or lower == "offline"
        )

    def _auth_headers(self) -> Dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.auth_token:
            headers["Authorization"] = f"Bearer {self.auth_token}"
        return headers

    def _sync_request(
        self,
        method: str,
        path: str,
        params: Optional[Dict[str, Any]] = None,
        json_body: Optional[Dict[str, Any]] = None,
        timeout: Optional[int] = None,
    ) -> ApiResponse:
        """Thread-safe synchronous HTTP request via httpx.Client (safe inside Qt worker threads)."""
        try:
            t = timeout or self.timeout
            with httpx.Client(base_url=self.base_url, timeout=t, follow_redirects=True) as client:
                response = client.request(
                    method=method.upper(),
                    url=path,
                    params=params,
                    json=json_body,
                    headers=self._auth_headers(),
                )
            self.sync_status.lastSyncedAt = datetime.now().isoformat()
            body: Any = None
            if response.content:
                try:
                    body = response.json()
                except Exception:
                    body = response.text
            if 200 <= response.status_code < 300:
                self.sync_status.syncError = None
                return ApiResponse(success=True, data=body, message="OK", timestamp=datetime.now().isoformat())
            msg = f"HTTP {response.status_code}"
            if isinstance(body, dict):
                raw_msg = body.get("message") or body.get("error") or msg
                msg = "; ".join(str(x) for x in raw_msg) if isinstance(raw_msg, list) else str(raw_msg)
            self.sync_status.syncError = msg
            return ApiResponse(success=False, data=body, message=msg, timestamp=datetime.now().isoformat())
        except Exception as e:
            self.sync_status.syncError = str(e)
            return ApiResponse(success=False, message=str(e), errors=[str(e)], timestamp=datetime.now().isoformat())

    @staticmethod
    def _unwrap_items(payload: Any, keys: tuple = ("data", "items", "results")) -> List[Dict[str, Any]]:
        if isinstance(payload, list):
            return payload
        if isinstance(payload, dict):
            for k in keys:
                val = payload.get(k)
                if isinstance(val, list):
                    return val
                if isinstance(val, dict) and isinstance(val.get("items"), list):
                    return val["items"]
        return []

    def fetch_leads_sync(self, page: int = 1, limit: int = 200, search: str = "", status: str = "") -> ApiResponse:
        params: Dict[str, Any] = {"page": page, "limit": limit}
        if search:
            params["search"] = search
        if status:
            params["status"] = status
        res = self._sync_request("GET", "/leads", params=params)
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "leads", "items")), message="OK")
        return res

    def create_lead_sync(self, lead_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/leads", json_body=lead_data)

    def update_lead_sync(self, lead_id: str, lead_data: Dict[str, Any]) -> ApiResponse:
        res = self._sync_request("PATCH", f"/leads/{lead_id}", json_body=lead_data)
        if not res.success:
            res = self._sync_request("PUT", f"/leads/{lead_id}", json_body=lead_data)
        return res

    def delete_lead_sync(self, lead_id: str) -> ApiResponse:
        return self._sync_request("DELETE", f"/leads/{lead_id}")

    def log_lead_call_sync(self, lead_id: str, outcome: str = "CONNECTED", note: str = "") -> ApiResponse:
        return self._sync_request(
            "POST",
            f"/leads/{lead_id}/activities",
            json_body={"type": "CALL", "outcome": outcome, "description": note or "Call logged from DAS CRM Windows"},
        )

    def add_lead_note_sync(self, lead_id: str, note: str) -> ApiResponse:
        return self._sync_request(
            "POST",
            f"/leads/{lead_id}/activities",
            json_body={"type": "NOTE", "description": note},
        )

    def fetch_deals_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/deals")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "deals", "items")), message="OK")
        return res

    def create_deal_sync(self, deal_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/deals", json_body=deal_data)

    def update_deal_stage_sync(self, deal_id: str, stage: str) -> ApiResponse:
        res = self._sync_request("PATCH", f"/deals/{deal_id}", json_body={"stage": stage})
        if not res.success:
            res = self._sync_request("PUT", f"/deals/{deal_id}", json_body={"stage": stage})
        return res

    def fetch_tasks_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/follow-ups")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "followUps", "items")), message="OK")
        return res

    def create_task_sync(self, task_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/follow-ups", json_body=task_data)

    def complete_task_sync(self, task_id: str) -> ApiResponse:
        res = self._sync_request("PATCH", f"/follow-ups/{task_id}/complete", json_body={"isCompleted": True})
        if not res.success:
            res = self._sync_request("PATCH", f"/follow-ups/{task_id}", json_body={"isCompleted": True, "status": "COMPLETED"})
        return res

    def fetch_quotations_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/quotations")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "quotations", "items")), message="OK")
        return res

    def create_quotation_sync(self, quote_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/quotations", json_body=quote_data)

    def fetch_products_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/products")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "products", "items")), message="OK")
        return res

    def create_product_sync(self, prod_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/products", json_body=prod_data)

    def fetch_contacts_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/contacts")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "contacts", "items")), message="OK")
        return res

    def create_contact_sync(self, contact_data: Dict[str, Any]) -> ApiResponse:
        return self._sync_request("POST", "/contacts", json_body=contact_data)

    def fetch_users_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/users")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "users", "items")), message="OK")
        return res

    def fetch_attendance_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/attendance")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "records", "attendance", "items")), message="OK")
        return res

    def punch_attendance_sync(self, action: str = "in") -> ApiResponse:
        endpoint = "/attendance/punch-in" if action == "in" else "/attendance/punch-out"
        return self._sync_request("POST", endpoint, json_body={"platform": "WINDOWS_DESKTOP"})

    def fetch_goals_sync(self) -> ApiResponse:
        res = self._sync_request("GET", "/goals")
        if res.success:
            return ApiResponse(success=True, data=self._unwrap_items(res.data, ("data", "goals", "items")), message="OK")
        return res

    def fetch_dashboard_bundle_sync(self) -> Dict[str, Any]:
        """Fetch consolidated live telemetry for dashboard & reports."""
        leads_r = self.fetch_leads_sync(limit=200)
        deals_r = self.fetch_deals_sync()
        quotes_r = self.fetch_quotations_sync()
        tasks_r = self.fetch_tasks_sync()
        return {
            "online": any(r.success for r in (leads_r, deals_r, quotes_r, tasks_r)),
            "leads": leads_r.data if (leads_r.success and isinstance(leads_r.data, list)) else [],
            "deals": deals_r.data if (deals_r.success and isinstance(deals_r.data, list)) else [],
            "quotations": quotes_r.data if (quotes_r.success and isinstance(quotes_r.data, list)) else [],
            "tasks": tasks_r.data if (tasks_r.success and isinstance(tasks_r.data, list)) else [],
        }

    def set_auth(self, token: str, tenant_url: str = None):
        """Set active JWT auth token and optionally update backend base URL."""
        self.auth_token = token
        if tenant_url:
            base = tenant_url.strip()
            if not base.endswith("/api") and "/api" not in base:
                base = f"{base.rstrip('/')}/api/v1"
            self.base_url = base
            self.client = httpx.AsyncClient(base_url=base, timeout=self.timeout)

    async def login(self, email: str, password: str) -> ApiResponse:
        """Authenticate user and get auth token"""
        try:
            response = await self.client.post(
                "/auth/login",
                json={"email": email, "password": password}
            )
            data = response.json()
            if response.status_code == 200:
                self.auth_token = data.get("token") or data.get("accessToken") or data.get("access_token")
                return ApiResponse(
                    success=True,
                    data=data.get("user"),
                    message="Login successful"
                )
            else:
                return ApiResponse(
                    success=False,
                    message=data.get("message", "Login failed"),
                    errors=data.get("errors", [])
                )
        except Exception as e:
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def get_leads(self, filters: Dict[str, Any] = None) -> ApiResponse:
        """Fetch leads with optional filters"""
        try:
            self.sync_status.isSyncing = True

            params = {
                "page": filters.get("page", 1) if filters else 1,
                "limit": filters.get("limit", 50) if filters else 50,
                "search": filters.get("search", "") if filters else "",
                "status": filters.get("status", "") if filters else "",
            }

            response = await self.client.get(
                "/leads",
                params=params,
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            self.sync_status.isSyncing = False
            self.sync_status.lastSyncedAt = datetime.now().isoformat()

            if response.status_code == 200:
                data = response.json()
                leads_list = data if isinstance(data, list) else data.get("data", data.get("leads", []))
                return ApiResponse(
                    success=True,
                    data=leads_list,
                    message=f"Fetched {len(leads_list)} leads"
                )
            else:
                return ApiResponse(
                    success=False,
                    message="Failed to fetch leads"
                )
        except Exception as e:
            self.sync_status.isSyncing = False
            self.sync_status.syncError = str(e)
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def create_lead(self, lead_data: Dict[str, Any]) -> ApiResponse:
        """Create new lead with validation"""
        # Validation
        errors = self._validate_lead(lead_data)
        if errors:
            self.validation_errors = {e.field: e for e in errors}
            return ApiResponse(
                success=False,
                message="Validation failed",
                errors=[e.message for e in errors]
            )

        try:
            self.sync_status.isSyncing = True

            response = await self.client.post(
                "/leads",
                json=lead_data,
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            self.sync_status.isSyncing = False

            if response.status_code == 201:
                return ApiResponse(
                    success=True,
                    data=response.json(),
                    message="Lead created successfully"
                )
            else:
                data = response.json()
                return ApiResponse(
                    success=False,
                    message=data.get("message", "Failed to create lead"),
                    errors=data.get("errors", [])
                )
        except Exception as e:
            self.sync_status.isSyncing = False
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def update_lead(self, lead_id: str, lead_data: Dict[str, Any]) -> ApiResponse:
        """Update existing lead"""
        try:
            self.sync_status.isSyncing = True

            response = await self.client.put(
                f"/leads/{lead_id}",
                json=lead_data,
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            self.sync_status.isSyncing = False

            if response.status_code == 200:
                return ApiResponse(
                    success=True,
                    data=response.json(),
                    message="Lead updated successfully"
                )
            else:
                return ApiResponse(
                    success=False,
                    message="Failed to update lead"
                )
        except Exception as e:
            self.sync_status.isSyncing = False
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def delete_lead(self, lead_id: str) -> ApiResponse:
        """Delete lead"""
        try:
            response = await self.client.delete(
                f"/leads/{lead_id}",
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            if response.status_code == 200:
                return ApiResponse(
                    success=True,
                    message="Lead deleted successfully"
                )
            else:
                return ApiResponse(
                    success=False,
                    message="Failed to delete lead"
                )
        except Exception as e:
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def bulk_delete_leads(self, lead_ids: List[str]) -> ApiResponse:
        """Bulk delete multiple leads"""
        try:
            response = await self.client.post(
                "/leads/bulk-delete",
                json={"ids": lead_ids},
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            if response.status_code == 200:
                data = response.json()
                return ApiResponse(
                    success=True,
                    message=f"Deleted {data.get('deletedCount', 0)} leads"
                )
            else:
                return ApiResponse(
                    success=False,
                    message="Failed to bulk delete leads"
                )
        except Exception as e:
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def export_leads(self, format: str = "csv", filters: Dict[str, Any] = None) -> ApiResponse:
        """Export leads in specified format (csv, xlsx, pdf)"""
        try:
            params = {"format": format}
            if filters:
                params.update(filters)

            response = await self.client.get(
                "/leads/export",
                params=params,
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )

            if response.status_code == 200:
                return ApiResponse(
                    success=True,
                    data=response.content,  # Binary content
                    message=f"Leads exported as {format.upper()}"
                )
            else:
                return ApiResponse(
                    success=False,
                    message="Failed to export leads"
                )
        except Exception as e:
            return ApiResponse(
                success=False,
                message="Network error",
                errors=[str(e)]
            )

    async def get_deals(self) -> ApiResponse:
        """Fetch deals pipeline data from backend"""
        try:
            response = await self.client.get(
                "/deals",
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )
            if response.status_code == 200:
                data = response.json()
                items = data if isinstance(data, list) else data.get("data", data.get("deals", []))
                return ApiResponse(success=True, data=items, message=f"Fetched {len(items)} deals")
            return ApiResponse(success=False, message="Failed to fetch deals", data=[])
        except Exception as e:
            return ApiResponse(success=False, message=str(e), errors=[str(e)], data=[])

    async def get_quotations(self) -> ApiResponse:
        """Fetch quotations list from backend"""
        try:
            response = await self.client.get(
                "/quotations",
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )
            if response.status_code == 200:
                data = response.json()
                items = data if isinstance(data, list) else data.get("data", data.get("quotations", []))
                return ApiResponse(success=True, data=items, message=f"Fetched {len(items)} quotations")
            return ApiResponse(success=False, message="Failed to fetch quotations", data=[])
        except Exception as e:
            return ApiResponse(success=False, message=str(e), errors=[str(e)], data=[])

    async def get_tasks(self) -> ApiResponse:
        """Fetch tasks and follow-ups from backend"""
        try:
            response = await self.client.get(
                "/follow-ups",
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )
            if response.status_code == 200:
                data = response.json()
                items = data if isinstance(data, list) else data.get("data", data.get("followUps", []))
                return ApiResponse(success=True, data=items, message=f"Fetched {len(items)} tasks")
            return ApiResponse(success=False, message="Failed to fetch tasks", data=[])
        except Exception as e:
            return ApiResponse(success=False, message=str(e), errors=[str(e)], data=[])

    async def get_dashboard_summary(self) -> ApiResponse:
        """Fetch top-level KPI telemetry summary"""
        try:
            response = await self.client.get(
                "/leads/summary",
                headers={"Authorization": f"Bearer {self.auth_token}"}
            )
            if response.status_code == 200:
                return ApiResponse(success=True, data=response.json(), message="Dashboard summary retrieved")
            return ApiResponse(success=False, message="Failed to fetch summary")
        except Exception as e:
            return ApiResponse(success=False, message=str(e), errors=[str(e)])

    # ── VALIDATION METHODS ──────────────────────────────────────────────────────────

    def _validate_lead(self, data: Dict[str, Any]) -> List[ValidationError]:
        """Validate lead data"""
        errors = []

        # Name validation
        if not data.get("name", "").strip():
            errors.append(ValidationError("name", "Lead name is required", "REQUIRED"))

        # Phone validation
        phone = data.get("phone", "").strip()
        if not phone:
            errors.append(ValidationError("phone", "Phone number is required", "REQUIRED"))
        elif len(phone) < 10:
            errors.append(ValidationError("phone", "Phone number must be at least 10 digits", "INVALID"))

        # Email validation (optional but validate if provided)
        email = data.get("email", "").strip()
        if email and "@" not in email:
            errors.append(ValidationError("email", "Invalid email format", "INVALID"))

        # Value validation
        value_str = data.get("value", "").strip()
        if value_str:
            try:
                val = float(value_str.replace("₹", "").replace("$", "").replace(",", ""))
                if val < 0:
                    errors.append(ValidationError("value", "Lead value cannot be negative", "INVALID"))
            except ValueError:
                errors.append(ValidationError("value", "Lead value must be a valid number", "INVALID"))

        return errors

    async def close(self):
        """Close HTTP client"""
        await self.client.aclose()

# ─────────────────────────────────────────────────────────────────────────────────────
# SINGLETON INSTANCE
# ─────────────────────────────────────────────────────────────────────────────────────

_api_client: Optional[DASCRMApiClient] = None

def get_api_client() -> DASCRMApiClient:
    """Get or create API client singleton"""
    global _api_client
    if _api_client is None:
        _api_client = DASCRMApiClient()
    return _api_client

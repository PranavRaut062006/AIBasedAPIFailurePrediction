from typing import List, Optional
from fastapi import APIRouter, Query, Response, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.ml import HistoryEventSchema, MonitoringReportSummary
from app.services.report_service import ReportService

router = APIRouter(prefix="/reports", tags=["Reports & Exports"])
report_service = ReportService()


@router.get(
    "/history",
    response_model=List[HistoryEventSchema],
    status_code=status.HTTP_200_OK,
    summary="Get unified chronological event history across tests, failures, predictions, and alerts",
)
def get_unified_history(
    category: Optional[str] = Query(None, description="Optional category: test, failure, prediction, alert, or all"),
    limit: int = Query(50, ge=1, le=200, description="Maximum number of events to return"),
    db: DbSession = None,
    current_user: CurrentUser = None,
) -> List[HistoryEventSchema]:
    events = report_service.get_unified_history(
        db=db,
        user_id=current_user.id,
        category=category,
        limit=limit,
    )
    return [HistoryEventSchema.model_validate(e) for e in events]


@router.get(
    "/summary",
    response_model=MonitoringReportSummary,
    status_code=status.HTTP_200_OK,
    summary="Get monitoring and health summary report for an API",
)
def get_monitoring_summary(
    apiId: str = Query(..., description="API ID to report on"),
    range: str = Query("24h", pattern="^(1h|6h|24h|7d)$", description="Time range"),
    db: DbSession = None,
    current_user: CurrentUser = None,
) -> MonitoringReportSummary:
    summary = report_service.get_monitoring_summary(
        db=db,
        api_id=apiId,
        user_id=current_user.id,
        time_range=range,
    )
    return MonitoringReportSummary.model_validate(summary)


@router.get(
    "/export",
    status_code=status.HTTP_200_OK,
    summary="Export sanitized telemetry records as CSV",
)
@router.get(
    "/export-csv",
    status_code=status.HTTP_200_OK,
    summary="Export sanitized telemetry records as CSV",
)
def export_telemetry_csv(
    apiId: Optional[str] = Query(None, description="Optional API ID to export. If omitted or 'all', exports fleet-wide"),
    limit: int = Query(1000, ge=1, le=5000),
    db: DbSession = None,
    current_user: CurrentUser = None,
) -> Response:
    csv_data = report_service.export_telemetry_csv(
        db=db,
        api_id=apiId,
        user_id=current_user.id,
        limit=limit,
    )
    filename = f"apishield_telemetry_{apiId}.csv" if apiId and apiId != "all" else "apishield_telemetry_fleet.csv"
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={
            "Content-Disposition": f"attachment; filename={filename}",
        },
    )

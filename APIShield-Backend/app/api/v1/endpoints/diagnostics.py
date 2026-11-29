from typing import List
from fastapi import APIRouter, Query, status

from app.api.deps import CurrentUser, DbSession
from app.schemas.ml import DiagnosticReport
from app.services.diagnostic_service import DiagnosticService

router = APIRouter(prefix="/diagnostics", tags=["Diagnostics & Root-Cause"])
diagnostic_service = DiagnosticService()


@router.get(
    "",
    response_model=List[DiagnosticReport],
    status_code=status.HTTP_200_OK,
    summary="Get root-cause diagnostics and recommendations across all user APIs",
)
def get_fleet_diagnostics(
    db: DbSession,
    current_user: CurrentUser,
    limit: int = Query(50, ge=1, le=200, description="Maximum number of APIs to analyze"),
) -> List[DiagnosticReport]:
    """Analyzes telemetry for verified facts, rule inferences, and recommendations across the user's API fleet."""
    reports = diagnostic_service.get_fleet_diagnostics(
        db=db,
        user_id=current_user.id,
        limit=limit,
    )
    return [DiagnosticReport.model_validate(r) for r in reports]


@router.get(
    "/{api_id}",
    response_model=DiagnosticReport,
    status_code=status.HTTP_200_OK,
    summary="Get root-cause diagnostics and recommendations for an API",
)
def get_api_diagnostics(
    api_id: str,
    db: DbSession,
    current_user: CurrentUser,
) -> DiagnosticReport:
    """Analyzes telemetry for verified facts, rule inferences, and concrete recommendations."""
    report = diagnostic_service.get_api_diagnostics(
        db=db,
        api_id=api_id,
        user_id=current_user.id,
    )
    return DiagnosticReport.model_validate(report)

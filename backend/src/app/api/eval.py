from fastapi import APIRouter

from app.api.dependencies import Sessions, Settings
from app.schemas import EvaluationRequest, TokenResponse
from app.services import auth_service

router = APIRouter(prefix="/api/eval", tags=["evaluation"])


@router.post("/token", response_model=TokenResponse)
async def evaluation_token(
    body: EvaluationRequest, sessions: Sessions, settings: Settings
) -> TokenResponse:
    return TokenResponse(
        token=await auth_service.create_evaluation_user(sessions, settings, body)
    )

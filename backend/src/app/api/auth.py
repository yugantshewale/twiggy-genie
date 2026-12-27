from fastapi import APIRouter

from app.api.dependencies import CurrentProfile, Sessions, Settings
from app.schemas import (
    LoginRequest,
    Profile,
    ProfilePatch,
    SignupCodeRequest,
    SignupCodeResponse,
    TokenResponse,
    VerifiedSignupRequest,
)
from app.services import auth_service, signup_verification

router = APIRouter(prefix="/api", tags=["auth and profile"])


@router.post("/auth/signup/code", status_code=202)
async def send_signup_code(
    body: SignupCodeRequest, sessions: Sessions, settings: Settings
) -> SignupCodeResponse:
    email = body.email.casefold()
    challenge_id = await signup_verification.send_code(sessions, settings, email)
    return SignupCodeResponse(challenge_id=challenge_id, email=email)


@router.post("/auth/signup", status_code=201)
async def signup(
    body: VerifiedSignupRequest, sessions: Sessions, settings: Settings
) -> TokenResponse:
    return TokenResponse(token=await auth_service.signup(sessions, settings, body))


@router.post("/auth/login")
async def login(
    body: LoginRequest, sessions: Sessions, settings: Settings
) -> TokenResponse:
    return TokenResponse(token=await auth_service.login(sessions, settings, body))


@router.get("/profile")
async def get_profile(profile: CurrentProfile) -> Profile:
    return profile


@router.patch("/profile")
async def patch_profile(
    body: ProfilePatch, profile: CurrentProfile, sessions: Sessions
) -> Profile:
    return await auth_service.update_profile(sessions, profile.id, body)

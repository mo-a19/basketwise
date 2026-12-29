from fastapi import APIRouter, Response

from ..errors import ApiError, not_found
from ..validate import Fields, Text
from ..web import Json, Public

NOTE = Fields(text=Text(trim=True, min=(3, "Type a few items or a meal"), max=1000, max_message="Keep it under 1,000 characters"))
HOUR = 3600

router = APIRouter(prefix="/assistant")


@router.post("/list")
def ai_list(call: Public) -> Response:
    """Works without an account. The note is not saved. Each call costs money, so the limits are tight."""
    body, assistant = call.body(NOTE), call.services.assistant
    if not assistant.enabled:
        raise not_found("Page")
    call.limit(f"ai:{call.ip}", 15, HOUR)
    try:
        call.limit("ai-all", call.services.env.AI_DAILY_LIMIT, 24 * HOUR)
    except ApiError:
        raise ApiError(429, "ai_limit", "The AI list has reached its limit for today. Search for products instead.") from None
    return Json(assistant.suggest(body["text"]))

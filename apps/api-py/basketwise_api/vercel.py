"""
The private demo on Vercel, which starts the API when a visitor comes and pauses
it between requests. Vercel loads `app` from here: see pyproject.toml. A host
that keeps the API running uses main.py instead.
"""
import asyncio
import logging
from typing import Any

from .app import create_app, create_services
from .db import Database, connect
from .demo import REFRESH, PriceKeeper, seed
from .env import load_env

log = logging.getLogger("basketwise")


def open_api() -> tuple[Database, Any]:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    env = load_env()
    if not env.DEMO_MODE:
        # Vercel may run several copies, and rate limits are counted in each one's memory.
        raise ValueError("Only the private demo runs here. Set DEMO_MODE to true.")
    # A paused API cannot notice that the database closed a connection, so each one is checked before use.
    db = connect(env.DATABASE_URL, env.DATABASE_SSL, env.DATABASE_POOL, patience=30, check_after=0)
    try:
        services = create_services(env, db)
        # Nothing runs between requests, so prices are refreshed on starting and not by a timer.
        PriceKeeper(services, None).catch_up(REFRESH)
        seed(services, env.DEMO_PASSWORD)
        return db, create_app(services)
    except BaseException:
        db.close()
        raise


class OnDemand:
    """Opens the database when the host starts the app. Not on import, because the settings may be missing during a build."""

    _api: Any = None

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "lifespan":
            return await self._api(scope, receive, send)
        await receive()
        try:
            db, self._api = await asyncio.to_thread(open_api)
        except Exception as err:
            log.exception("The API could not start")
            return await send({"type": "lifespan.startup.failed", "message": str(err)})
        log.info("Demo ready. All prices are invented.")
        await send({"type": "lifespan.startup.complete"})
        await receive()
        await asyncio.to_thread(db.close)
        await send({"type": "lifespan.shutdown.complete"})


app = OnDemand()

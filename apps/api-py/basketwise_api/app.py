"""Puts the parts together. See main.py for starting the server."""
from collections.abc import Sequence
from dataclasses import dataclass

from fastapi import FastAPI
from starlette.exceptions import HTTPException

from .adapters import FeedAdapter, StoreAdapter
from .assistant import AssistantService
from .auth import AuthService
from .catalogue import CatalogueService
from .db import Database
from .demo_data import DemoAdapter
from .env import Env
from .errors import ApiError
from .mailer import Mailer
from .matching import MatchingService
from .routes import admin, assistant, auth, catalogue, shopping
from .shopping import ShoppingService
from .sync import SyncService, SystemLog
from .web import Gate, RateLimiter, on_api_error, on_http_error, on_unexpected_error


@dataclass
class Services:
    env: Env
    db: Database
    limiter: RateLimiter
    log: SystemLog
    mailer: Mailer
    auth: AuthService
    catalogue: CatalogueService
    matching: MatchingService
    sync: SyncService
    shopping: ShoppingService
    assistant: AssistantService


def create_adapters(env: Env) -> list[StoreAdapter]:
    if env.CATALOGUE_SOURCE == "demo":
        return [DemoAdapter("tesco"), DemoAdapter("sainsburys")]
    return [FeedAdapter("tesco", env.FEED_URL_TESCO, env.FEED_TOKEN), FeedAdapter("sainsburys", env.FEED_URL_SAINSBURYS, env.FEED_TOKEN)]


def create_services(env: Env, db: Database, adapters: Sequence[StoreAdapter] | None = None) -> Services:
    log, mailer, matching, catalogue_ = SystemLog(db), Mailer(env), MatchingService(db), CatalogueService(db, env)
    sync = SyncService(db, create_adapters(env) if adapters is None else adapters, matching, log)
    sync.prepare()
    return Services(
        env=env, db=db, limiter=RateLimiter(), log=log, mailer=mailer, auth=AuthService(db, env, mailer), catalogue=catalogue_, matching=matching,
        sync=sync, shopping=ShoppingService(db, catalogue_), assistant=AssistantService(env, catalogue_),
    )


def create_app(services: Services) -> Gate:
    # The pages FastAPI makes about itself are off: this API answers the website, not people.
    app = FastAPI(title="Basketwise API", openapi_url=None, docs_url=None, redoc_url=None, redirect_slashes=False)
    app.state.services = services
    app.add_exception_handler(ApiError, on_api_error)
    app.add_exception_handler(HTTPException, on_http_error)
    app.add_exception_handler(Exception, on_unexpected_error)
    for module in (auth, catalogue, shopping, assistant, admin):
        app.include_router(module.router, prefix="/api")
    return Gate(app, services.env.API_SHARED_SECRET)

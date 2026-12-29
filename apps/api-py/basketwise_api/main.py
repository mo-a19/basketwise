"""
Starts the API:           python -m basketwise_api
Maintenance commands:     python -m basketwise_api migrate | sync
"""
import logging
import sys
from datetime import timedelta

import uvicorn

from .app import create_app, create_services
from .db import connect
from .demo import PriceKeeper, seed
from .env import load_env, read_env_file

log = logging.getLogger("basketwise")
# Prices count as out of date after two days, so the demo refreshes them well before that.
_DEMO_REFRESH = timedelta(hours=12)


def main(command: str = "serve") -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if command not in ("serve", "migrate", "sync"):
        sys.exit("Usage: python -m basketwise_api [migrate | sync]")
    read_env_file()
    try:
        env = load_env()
    except ValueError as err:
        sys.exit(str(err))
    db = connect(env.DATABASE_URL, env.DATABASE_SSL, env.DATABASE_POOL)
    keeper = None
    try:
        if command == "migrate":
            return log.info("migrate finished")
        services = create_services(env, db)
        if command == "sync":
            services.sync.sync_all()
            return log.info("sync finished")

        if env.CATALOGUE_SOURCE == "demo":
            log.warning("Using DEMO DATA. All prices are invented.")
        every = _DEMO_REFRESH if env.DEMO_MODE else timedelta(minutes=env.SYNC_INTERVAL_MINUTES) or None
        keeper = PriceKeeper(services, every)
        if env.DEMO_MODE:
            keeper.catch_up()
            seed(services, env.DEMO_PASSWORD)
            log.info("Demo account ready")
        keeper.start()
        # The port opens only now, so an answer from the API means that it is ready.
        uvicorn.run(create_app(services), host=env.HOST, port=env.PORT, server_header=False, proxy_headers=False, access_log=False, log_config=None)
    finally:
        if keeper:
            keeper.stop()
        db.close()

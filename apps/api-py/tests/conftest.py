"""
A clean database for each API that a test starts.

By default this is the development database, in memory. Set TEST_DATABASE_URL to
use a real PostgreSQL server: each test then gets a new database of its own,
and no existing database on that server is touched.
"""
import os
import secrets
import socket
import subprocess
from pathlib import Path

import pytest
from helpers import Api

from basketwise_api.db import Database

ROOT = Path(__file__).parents[3]


@pytest.fixture(scope="session")
def memory_database():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen(["node", str(ROOT / "scripts/dev-db.mjs"), "memory", str(port)], stdout=subprocess.PIPE, text=True)
    try:
        assert "ready" in server.stdout.readline(), "The development database did not start. Run npm install first."
        yield f"postgres://postgres:postgres@127.0.0.1:{port}/postgres"
    finally:
        server.terminate()
        server.wait(10)


@pytest.fixture(scope="module")
def new_database(request):
    """Call it for the address of an empty database."""
    server = os.environ.get("TEST_DATABASE_URL")
    if not server:
        url = request.getfixturevalue("memory_database")

        def empty():
            with Database(url).session() as s:
                s.script("drop schema if exists drizzle cascade; drop schema public cascade; create schema public")
            return url
        yield empty
        return

    names = []

    def create():
        names.append(f"basketwise_test_{secrets.token_hex(6)}")
        Database(server).run(f"create database {names[-1]}")
        return f"{server.rsplit('/', 1)[0]}/{names[-1]}"
    yield create
    for name in names:
        Database(server).run(f"drop database {name} with (force)")


@pytest.fixture
def start_api(new_database):
    """
    Starts an API for one test. In memory there is one database, so starting a
    second API empties the first one: the tests never need both at once.
    """
    running = []

    def start(adapters=None, **settings):
        running.append(Api(new_database(), adapters, **settings))
        return running[-1]
    yield start
    for api in running:
        api.stop()


@pytest.fixture(scope="module")
def start_shared(new_database):
    """The same, for an API that a whole file uses."""
    running = []

    def start(adapters=None, **settings):
        running.append(Api(new_database(), adapters, **settings))
        return running[-1]
    yield start
    for api in running:
        api.stop()

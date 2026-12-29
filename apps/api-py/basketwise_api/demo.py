"""The private demo: a sample account, and prices that stay fresh although the host sleeps."""
import logging
import threading
from datetime import timedelta

from .app import Services
from .crypto import hash_password
from .js import now

log = logging.getLogger("basketwise.demo")
EMAIL = "demo@example.com"
# Prices count as out of date after two days, so the demo refreshes them well before that.
REFRESH = timedelta(hours=12)
_SAMPLE = ["semi skimmed", "heinz baked beans", "lurpak", "fusilli", "colgate"]


def seed(services: Services, password: str) -> None:
    """Creates the demo account, or resets its password, and gives it a sample list."""
    user_id = services.db.value("""
        insert into users (email, name, password_hash, email_verified_at, role) values (:email, 'Demo Shopper', :hash, :now, 'shopper')
        on conflict (email) do update set password_hash = excluded.password_hash, email_verified_at = excluded.email_verified_at, role = excluded.role
        returning id""", email=EMAIL, hash=hash_password(password), now=now())
    if services.shopping.lists(user_id):
        return
    items = []
    for q in _SAMPLE:
        found = services.catalogue.search(q, perPage=1)["items"]
        if found:
            items.append({"productId": found[0]["id"], "quantity": 3})
    services.shopping.create_list(user_id, "Weekly shop", items)


class PriceKeeper:
    """
    Updates prices when they are older than `every`, for as long as the API runs.
    Without `every` it only fills an empty database, once.
    """

    def __init__(self, services: Services, every: timedelta | None):
        self._services, self._every = services, every
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._keep, name="prices", daemon=True)

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def catch_up(self, limit: timedelta | None = None) -> None:
        """Updates prices now if they are missing or older than `limit`. Without a limit, if they count as out of date."""
        age = self._age()
        if age is None or age >= (limit or timedelta(hours=self._services.env.PRICE_STALE_HOURS)):
            self._update()

    def _age(self) -> timedelta | None:
        oldest = self._services.sync.oldest_update()
        return now() - oldest if oldest else None

    def _update(self) -> None:
        try:
            self._services.sync.sync_all()
        except Exception as err:
            log.error("Price update failed: %s", err)

    def _keep(self) -> None:
        while not self._stop.is_set():
            wait = timedelta(minutes=5)
            try:
                age = self._age()
                if age is None or (self._every and age >= self._every):
                    self._update()
                    age = timedelta(0)
                if not self._every:
                    return
                wait = self._every - age
            except Exception as err:
                log.error("Could not read the age of the prices: %s", err)
            self._stop.wait(max(wait.total_seconds(), 60))

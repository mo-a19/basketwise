import json
import logging
import secrets
import smtplib
import ssl
import time
from email.message import EmailMessage
from pathlib import Path
from urllib.parse import unquote, urlsplit

from .env import Env

log = logging.getLogger("basketwise.mail")


class Mailer:
    """Sends through SMTP when configured. Otherwise saves each email to a local folder."""

    def __init__(self, env: Env):
        self._env = env

    def send(self, to: str, subject: str, text: str) -> None:
        if self._env.SMTP_URL:
            self._smtp(to, subject, text)
            return
        folder = Path(self._env.MAIL_OUTBOX_DIR).resolve()
        folder.mkdir(parents=True, exist_ok=True)
        file = folder / f"{time.time_ns() // 1_000_000}-{secrets.token_hex(3)}.json"
        file.write_text(json.dumps({"to": to, "subject": subject, "text": text}, indent=2, ensure_ascii=False), "utf-8")
        log.info('Email "%s" saved to %s', subject, file)

    def _smtp(self, to: str, subject: str, text: str) -> None:
        mail = EmailMessage()
        mail["From"], mail["To"], mail["Subject"] = self._env.MAIL_FROM, to, subject
        mail.set_content(text)
        url = urlsplit(self._env.SMTP_URL)
        context = ssl.create_default_context()
        if url.scheme == "smtps":
            server = smtplib.SMTP_SSL(url.hostname, url.port or 465, timeout=30, context=context)
        else:
            server = smtplib.SMTP(url.hostname, url.port or 587, timeout=30)
        with server:
            if url.scheme != "smtps":
                server.ehlo()
                if server.has_extn("starttls"):
                    server.starttls(context=context)
            if url.username:
                server.login(unquote(url.username), unquote(url.password or ""))
            server.send_message(mail)

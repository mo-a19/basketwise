import re

from pricefeed.clean import check_digit

from ..js import S

__all__ = ["check_digit", "normalise_gtin"]


def normalise_gtin(raw: str | None) -> str | None:
    """
    Pads a barcode to 14 digits, or returns None if it is not a valid GTIN.
    Store-internal codes (starting 02 or 2 in EAN-13) are rejected because two
    retailers can use the same internal number for different goods.
    """
    if not raw:
        return None
    digits = re.sub(S, "", raw)
    if not re.fullmatch(r"[0-9]+", digits) or len(digits) not in (8, 12, 13, 14):
        return None
    if check_digit(digits[:-1]) != int(digits[-1]):
        return None
    if len(digits) == 13 and digits.startswith(("2", "02")):
        return None
    if not digits.strip("0"):
        return None
    return digits.zfill(14)

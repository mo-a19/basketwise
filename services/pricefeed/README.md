# Price feed cleaner

Supermarket price files arrive in different shapes: other column names, pence or pounds, shorthand in capitals, missing barcodes. This Python tool turns them into the one format the Basketwise API reads, and matches the same product across shops.

It needs Python 3.11 or newer and nothing else.

```
cd services/pricefeed
python -m pricefeed samples/shops.json --out out
```

```
tesco: 22 rows read, 20 written, 1 dropped
sainsburys: 21 rows read, 20 written, 1 dropped
18 products matched, 1 to review, 7 barcodes filled in
```

The sample files hold invented prices and barcodes.

## What it writes

| File | What it is |
|---|---|
| `tesco.ndjson`, `sainsburys.ndjson` | Feeds for the API, as described in `docs/FEED_FORMAT.md` |
| `matches.csv` | Every pair found, how, and whether it is certain or needs a person |
| `problems.csv` | Every row dropped and every value ignored, with its line number |

## How products are matched

1. The same valid barcode pairs two rows, unless their sizes or names clearly differ.
2. Without a barcode, the brand and pack size must agree and the names must be close. Word order and small typos do not matter. Skimmed never pairs with whole, and four tins never pair with one.
3. Own-label goods pair only with own-label goods.
4. Two equally good partners, an unknown size or two different barcodes go to review.

When a certain match of a branded product has a barcode on one side only, the tool copies it to the other. The API then pairs the two by barcode. Own-label goods never share one, because each shop's version is a different product.

## Using it with the app

```
CATALOGUE_SOURCE=feed
FEED_URL_TESCO=/path/to/out/tesco.ndjson
FEED_URL_SAINSBURYS=/path/to/out/sainsburys.ndjson
```

Then choose Update prices in the admin area, or set `SYNC_INTERVAL_MINUTES`. The app marks a price out of date after `PRICE_STALE_HOURS`, so raise that to try the dated samples later on.

If more than a fifth of a shop's rows are unusable, the tool stops and leaves the last good files alone. Change the limit with `--max-dropped`.

## Another shop

Add an entry to the shops file: its file name, delimiter, encoding, price unit, date format and own brands, which column holds what, and how its departments map to our aisles. Times without a zone are read as UTC.

## Tests

```
python -m unittest
```

`samples/clean` is also read by the API's tests, so run the tool again after a change that affects the output:

```
python -m pricefeed samples/shops.json --out samples/clean
```

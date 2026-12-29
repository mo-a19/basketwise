# Connecting a price provider

The API reads one feed per supermarket: newline-delimited JSON, one product per line, complete each time. A provider can deliver this directly, or the Python tool in `services/pricefeed` can turn their files into it.

```json
{"id":"254656543","name":"Heinz Baked Beans in Tomato Sauce 415g","brand":"Heinz","own_label":false,"gtin":"5000157024671","category":"food-cupboard","url":"https://www.tesco.com/groceries/en-GB/products/254656543","price_pence":140,"available":true,"checked_at":"2026-12-26T06:00:00Z","promotions":[{"kind":"multibuy","quantity":3,"pence":350,"label":"3 for £3.50"}]}
```

The values above are an illustration, not real prices.

| Field | Required | Notes |
|---|---|---|
| `id` | Yes | The provider's stable id for this store's product |
| `name` | Yes | Include the size if `size` is absent |
| `price_pence` | Yes | Shelf price, whole pence |
| `checked_at` | Yes | When the price was last confirmed. Drives the out-of-date flag |
| `brand`, `gtin`, `size` | Recommended | Better matching. Barcodes give the most reliable matches |
| `own_label` | Recommended | True for the store's own brand. Allows own-label equivalents |
| `category` | No | One of our category ids, such as `dairy-eggs` |
| `url` | No | Must be https on the store's own site, or it is dropped. The extension needs it |
| `image_url` | No | https only. Check that the licence covers display |
| `available` | No | Defaults to true |
| `promotions` | No | `kind`: `multibuy` (`quantity` for `pence` in total) or `price` (`pence` each). Set `loyalty_only` for card prices |

## Settings

```
CATALOGUE_SOURCE=feed
FEED_URL_TESCO=https://…
FEED_URL_SAINSBURYS=https://…
FEED_TOKEN=…            # sent as Authorization: Bearer
FEED_LICENCE_CONFIRMED=true
```

## What happens on an update

- Bad rows are skipped and logged. Good rows still load.
- Busy or failing servers are retried. Refused access is not.
- If a run fails, existing prices stay and age towards "out of date".
- Products missing from the feed are marked unavailable. If a large share vanish at once, the feed is assumed to be broken and nothing is marked.
- An older `checked_at` never overwrites a newer price.

## Another supermarket

Add it to `STORES` and `STORE_HOSTS` in `apps/api-py/basketwise_api/adapters.py`, create its adapter in `create_adapters` in `app.py`, and add its feed setting to `env.py`. For the extension, add it to `STORES` in `apps/extension/src/transfer.ts` and to `matches` in `build.mjs`. A provider with a different kind of API needs a new class with the same methods as `FeedAdapter`.

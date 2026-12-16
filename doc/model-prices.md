# Model prices

The API-equivalent cost of plan usage, and the budgets that count it, need a list
price for each model. Paperclip looks in this order:

1. The last good copy of LiteLLM's published price file.
2. The table in `server/src/services/model-list-prices.ts`.
3. The newest version of the same model family, shown as "price assumed".

Only the data file is used, not LiteLLM's software. The request carries no
account, key or company data.

## When it downloads

A cost read starts a download when the last one is more than a day old. The read
does not wait for it. An idle server downloads nothing. After a failure, the next
try is an hour later. The copy is in `data/model-prices.json` in the instance
directory, so it survives a restart.

## What it accepts

- A failed or broken download changes nothing.
- A model that is gone from the file keeps its price.
- A new Claude or GPT model gets its price at once.
- If any rate of a known model changes by more than a factor of two, the model
  keeps its old price and the Costs page names it. To accept the new price, put
  it in the table in the code.

The Costs page also names new Claude and GPT models that the model dropdown does
not have. Paperclip does not add them, because the file does not say which models
your plan accepts.

## Settings

- `PAPERCLIP_MODEL_PRICE_FEED_ENABLED=false` turns the download and the saved
  copy off.
- `PAPERCLIP_MODEL_PRICE_FEED_URL` reads another file in the same format.

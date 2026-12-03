# Troubleshooting

## The plugin says "backend unreachable"

1. Start the backend: `npm start --prefix backend`, and leave that Terminal window open.
2. Keep **Backend URL** as `http://localhost:8787` unless you changed `PORT`.
3. If you changed the port or host, the plugin's `manifest.json` must allow that exact origin; re-import it.

## The plugin says "wrong access token"

The backend has `AUTH_TOKEN` set and the plugin's **Access token** field does not match it. Paste the same value into the field, or remove `AUTH_TOKEN` from `.env` for a loopback-only backend and restart it.

## The backend exits with "refusing to listen … without AUTH_TOKEN"

`HOST` is set to something other than `127.0.0.1`. Either remove `HOST`, or set a long random `AUTH_TOKEN` and enter it in the plugin.

## "backend missing ANTHROPIC_API_KEY", "OPENAI_API_KEY", or "Figma OAuth app settings"

Fill in `.env` from `.env.example` in the repository root (the filename is exactly `.env`, not `.env.txt`) and restart the backend. Do not print the file into chat while debugging.

Only the selected provider's key is needed. If you chose OpenAI but the plugin
asks for `ANTHROPIC_API_KEY`, set `REVIEW_PROVIDER=openai` in `.env`, save,
stop the backend with **Control + C**, and start it again. A line beginning
with `#` is a comment and will not change the provider.

## "OpenAI model token prices" are missing

Set both `OPENAI_INPUT_PRICE_PER_1M` and `OPENAI_OUTPUT_PRICE_PER_1M` in `.env`.
Use your chosen model's current standard USD prices per one million tokens,
as numbers without `$`. Output price must be greater than zero. Save and
restart the backend, then choose **Test connection** in the plugin.

## The plugin says Ready, but the review reports an API key, model, or billing error

**Ready** checks local configuration and the Figma connection. It does not make
a paid AI request. Make sure the selected provider's API key is valid, the API
account has billing enabled, and the configured model is available to that
account. A ChatGPT or Claude chat subscription does not supply API billing.
For OpenAI, set `OPENAI_MODEL` to an available model that supports the Responses
API, function calling, and image input. Save and restart after editing `.env`.

## The review reaches its budget before finishing

Try one check on a smaller selection first. If needed, deliberately increase
`PRODUCT_RUN_BUDGET_USD` in `.env` and restart. OpenAI estimates use the two
token-price settings; check that they match the selected model. The last API
request can take estimated spending over the limit.

## "Previous response cannot be used … due to Zero Data Retention"

Update this checkout, restart the backend, and run a new check. Older versions
used `previous_response_id`, which requires stored responses. The current
adapter uses `store: false` and carries the conversation in backend memory,
so your organization's Zero Data Retention settings can stay enabled.

## An OpenAI follow-up has no local conversation history

Run a new check. Follow-ups need the previous job's history in backend memory.
Restarting the backend or removing an old job clears that context; reviews
from an older stored-response version cannot be resumed after updating.

## "OpenAI review context exceeded the local history limit"

Run a new check on a smaller selection. The adapter limits replayed context
to 32 MiB, including screenshots and tool results, rather than retaining an
unbounded transcript in memory.

## Connect Figma OAuth app fails or never shows Ready

- The OAuth app's callback URL must exactly match `FIGMA_OAUTH_REDIRECT_URI`, including `http://localhost:8787/oauth/figma/callback`.
- Every scope listed in [SETUP.md](../SETUP.md) must be enabled on the OAuth app.
- Finish the browser approval in the same session, then return to Figma. Choose **Test connection** to re-check.
- `GET http://localhost:8787/health` reports whether OAuth is configured and connected, without showing secrets.

## 401/403 from Figma during a review

- The connected Figma account must be able to open the file.
- Disconnect and reconnect in **Backend settings** if the token may have been revoked.
- Variable names need an Enterprise plan and `FIGMA_OAUTH_INCLUDE_VARIABLES=true`; reviews continue without them.

## Figma URL is rejected

Use a full `https://www.figma.com/design/...`, `/file/...`, `/proto/...`, or `/board/...` link. Lookalike hosts, HTTP, community URLs, and shortened links are intentionally rejected. Copy the link from the file/share menu.

## The wrong page or too much content is reviewed

Use **Current selection** or **Describe an area** in the plugin, or say what to focus on under **Anything to add?**.

## Read times out or output is truncated

Use a section, frame, or selection scope instead of a whole large page. `summary.truncated > 0` means the emitted node cap was reached. Increase `FIGMA_TIMEOUT_MS` only after checking scope; a larger deadline does not make an excessive review more useful.

## Screenshots fail

If OpenAI reports that an image exceeds its patch limit, update and restart
the backend, then start a new check. The adapter now requests bounded `high`
detail instead of default `auto`, which can preserve a very large render.
For readable copy evidence, select an individual screen or a smaller group
within a large section; an overview may need downscaling.

If a screenshot still cannot be processed, the OpenAI review continues with
inspected text and structure. The result says **finished with limited visual
evidence** and explains the gap. It can retain or add supported findings;
visually dependent findings are omitted. No findings in this state does not
mean a complete visual review passed. Start a new check to try screenshots
again; replies retain the original evidence limitation.

The API may not render an unsupported/deleted node, the signed URL may expire, or the download may exceed its redirect, size, or time limit. Re-read current frame IDs and retry a smaller PNG batch. Continue structurally and state the visual evidence gap if rendering remains unavailable.

## Findings did not appear as annotations

- Keep the plugin open until the review finishes, or reopen it afterwards; it adds staged annotations when it receives the completed job.
- The file must be open in Design Mode and you need edit access.
- Rejected or resolved issues are held back on purpose; check the history lists.
- A review that finishes with nothing to add, plus a notice saying findings "couldn't be read", means the compiled review tools in `dist/` are out of date. Run `npm run build` from the repo root and start the check again. `GET /health` reports this as `mcpBuild`, and the backend warns about it at startup.
- If a finding was on a layer type that cannot hold annotations, the plugin moves it to the nearest container and says where.

## A backend job disappeared

Jobs live in process memory. A backend restart loses active and finished jobs, and the plugin receives a 404. Run the check again; the file is unchanged by a job that never completed.

## Public-content check flags a file

Remove or replace the private marker; do not weaken the check just to pass. If it is genuinely public/required attribution, update the scanner narrowly and document the exception in the pull request. Also run an independent secret/provenance review.

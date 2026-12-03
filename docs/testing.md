# Test CritCheck before merging

Use this checklist for the OpenAI provider change. Automated tests can check
the connection code; a person still needs to check a real review in Figma.
API reviews cost money. Use a small, disposable design you are allowed to send
to the selected provider.

## 1. Prepare the candidate

The maintainer checks out the PR branch and runs these commands from
the project root:

```bash
npm ci
npm ci --prefix backend
npm run verify
```

Pass: the command finishes without failed tests or checks. These tests do not
contact Figma, OpenAI, or Anthropic. They include a simulated OpenAI API and a
local test MCP process for images, annotation staging, permissions, follow-ups,
budgets, API errors, and cancellation. They do not measure live review quality.
The mock rejects stored-response chaining and verifies that complete context,
including encrypted reasoning, is replayed for ZDR-compatible tool turns and
follow-up questions, without exposing that context through job polling.
It also includes a valid PNG matching the 32,868-patch large-render failure
and checks that bounded image detail is preserved across turns and replies.
Image-error tests also verify that text-supported findings survive or can be
staged after the error, while accepted history remains unchanged and the
plugin labels completed results as having limited visual evidence. Unrelated
provider errors and cancellation retain their failure behavior.

For a new tester, the maintainer should provide a ZIP or prepared checkout of
**this PR's branch**, not `main`, with the setup guide inside it. Record the
commit being tested so the result applies to the candidate you intend to merge.

## 2. Test the first-time setup with a nontechnical person

Give someone who has not used CritCheck the branch and [SETUP.md](../SETUP.md).
Use a fresh folder on their computer. They may use the coding-assistant setup route.
Ask them to share their screen, hiding secrets while entering credentials.

Say: **“Use this guide to run a review on a sample Figma design. Tell me what
you expect to happen and where you get stuck.”** Let them follow the guide;
record each point where you have to explain something it does not cover.

Pass when they can:

- Find the project folder (the one with `SETUP.md`) and choose Claude or OpenAI.
- Understand that API use is billed separately from their chat subscription.
- Complete the account and local setup, using the assistant if desired.
- Import `figma-plugin/manifest.json`, connect Figma, and reach **Ready**.
- Run a check, find the result, and explain which layer needs attention.
- Stop the backend and start it again without repeating the installation.

Record setup time, assistance used, and any confusing wording. If you must
invent missing instructions, update the guide and have them try that step
again. A maintainer's successful install alone does not establish that this
setup works for a first-time nontechnical user.

## 3. Make a small test file

In a new Figma design file that you can edit:

1. Create a frame named **Checkout**. Add the heading **Shipping details**, a
   field label **Email address**, and a button with the text **Do thing**.
2. Beside it, create a frame named **Unrelated screen**. Add a button also
   labelled **Do thing**. This helps you spot a review that ignores your scope.
3. Select only **Checkout** on the canvas.

These examples are deliberately simple. Use all severity levels for the test,
so a useful finding is not hidden by a severity filter.

## 4. Run the OpenAI walkthrough

Follow [SETUP.md](../SETUP.md#5-fill-in-env) for the OpenAI configuration. Set
`PRODUCT_RUN_BUDGET_USD=1` initially; this is an estimated stop, not a billing
guarantee. Restart the backend. The maintainer can open
`http://localhost:8787/health` and confirm `provider` is `openai` and the model
matches the one selected in `.env`. If `AUTH_TOKEN` is set, use an authenticated
request instead of a browser tab; do not share the token.

In the plugin, choose **Test connection** and confirm **Ready**, then:

| Test | What to do | Pass when |
|---|---|---|
| Focused review | **New check → Current selection → Copy → Run Copy check** | Progress appears, the check finishes, and any findings describe the selected Checkout frame. No findings are placed on Unrelated screen. |
| Known issue | Run **Customise your check**, with only that check selected. Enter: “Every primary button must say Continue. Flag the button labelled Do thing and suggest Continue.” | A finding identifies the Checkout button and recommends Continue. If nothing appears, check all severity levels and the run's errors/notices; do not count an empty result as a pass for this case. |
| Find the layer | Open **Findings** and select that finding. | It leads you to the correct layer and has a readable annotation. |
| Follow-up | Expand **Ask a follow-up**, enter “Why is Continue clearer here?”, and choose **Send**. | The answer continues the same review and explains the button finding. No missing-response or session error appears. |
| Zero Data Retention | If your API organization has ZDR enabled, run the same review and follow-up with that key. Keep the organization's retention settings enabled. | Tool calls and follow-ups complete without a stored-response or Zero Data Retention error. |
| Large render | Run on a large frame/section that previously exceeded the image patch limit, then repeat on a smaller screen for detailed copy inspection. | The large image is accepted without a patch-limit error; the review acknowledges any evidence that is too small to read and inspects smaller nodes as needed. |
| Read-only question | Open **Ask**. Choose the same selection and ask “What is the main action on this screen?” Note the number of findings first. | An answer appears and no new annotations are added. |
| Repeat review | Repeat the same custom check on the same selection. | The same issue updates rather than creating a duplicate annotation for that issue on that layer. |
| Cancel | Start another check, then choose **Cancel** while progress is visible. | It settles into a canceled state. No new annotations from the canceled check appear afterwards, and you can start a fresh check. Work already sent to the provider may still cost money. |
| Reopen | Close and reopen the plugin after a completed check. | Existing findings are still available and are not added a second time. |

If the $1 budget ends the check early, record that outcome. Reduce the scope
or intentionally raise the limit and retry. A budget error is not a completed
review. Record the actual model and estimated cost shown for each successful
run; using a different model can change quality and cost.

## 5. Check setup mistakes and the Claude default

The maintainer can do these checks; the new tester should be able to understand
the message and find its remedy in [troubleshooting](troubleshooting.md).
Restart the backend after each settings change, reopen **Backend settings**,
and choose **Test connection**.

| Configuration | Expected result |
|---|---|
| OpenAI selected; `OPENAI_API_KEY` empty | The plugin names the missing OpenAI key. It does not ask for an Anthropic key. |
| OpenAI selected; one token price empty | The plugin says OpenAI model token prices are missing. Restoring both valid numbers allows connection. |
| Claude selected; only `ANTHROPIC_API_KEY` supplied | The plugin does not ask for an OpenAI key or prices. A small Copy review and follow-up succeed. |
| `REVIEW_PROVIDER` removed | The backend selects Claude, preserving the existing default. |

Restore the intended provider and valid settings when finished. Do not submit
a made-up key or deliberately trigger a paid runaway review to test errors;
the automated tests cover authentication failures, budgets, and interrupted
requests without a bill.

## 6. Record the merge decision

Copy this into your own test notes (never include credentials):

```text
Commit:
Tester / date:
Operating system and Figma version:
Provider / actual model:
Automated verify: pass / fail
Fresh setup: pass / fail; time; assistant or human help used
Selected-frame review and known-issue annotation: pass / fail
Follow-up and Ask (no annotations): pass / fail
Repeat review, cancel, and reopen: pass / fail
Limited-visual-evidence label and supported findings after image failure: pass / fail
Missing-key and missing-price messages: pass / fail
Claude review and follow-up regression: pass / fail
Estimated test cost:
Confusing steps / errors / screenshots with secrets hidden:
```

Before merging this provider change, get a passing automated run, a real
OpenAI review with the cases above, and a Claude regression check. If claiming
that nontechnical users can get started, include an observed first-time setup
result; do not infer it from automated tests. Public publication has its own
[release checklist](release-checklist.md).

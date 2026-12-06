# Markdown Annotator skill evals

[evals.json](evals.json) contains six prompts with input files and observable
pass criteria. These evaluate agent behavior. The editor and format contract
tests live in [tests](../).

## Run the evals

1. Install the plugin using the [repository instructions](../../docs/review-guide.md#install-the-agent-plugin).
2. For each case, start a fresh Codex session in a temporary directory outside
   the plugin checkout. Copy its listed files there. Keep `example/sample.md`
   under `example/` and put files from `fixtures/` at the temporary
   workspace root. Keep an untouched copy of the input files.
3. Send only the case's `prompt` to Codex. Leave skill selection implicit and
   keep the rubric out of the agent's context.
4. Grade each expectation against the response, session trace, and resulting
   files. For the editor case, verify the launched file path and check that
   the browser opens the bundled editor. If a browser is unavailable, grade
   the fallback and record that the launch itself was untested. For the
   routing case, inspect the trace for skill activation and browser calls.
   Compare inputs byte-for-byte wherever the rubric calls for unchanged files.
5. Record a pass only when every applicable expectation is met. Record the
   model, client version, and evidence for any failures or untested steps.

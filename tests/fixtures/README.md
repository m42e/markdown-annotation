# Annotation conformance fixtures

[Resolution cases](resolution.json) contain a searchable Markdown body and an
active entry. To validate a whole payload, supply the entry ID, matching
operation kind, timestamps, and a single initial created event. The expected
result includes the state, relocation flag, `locationVerified` flag, and
ordered candidates with their purpose and half-open Unicode code-point offsets.
Read-only resolution must leave the input unchanged. A completion candidate
never authorizes another application of the proposed edit.

[Embedded write cases](embedded.json) all use the same schema-valid payload
with an empty entries array. With successful cases, the saved representation
must recover the exact original body and payload. With failures, the writer
must report the embedding error and leave the source unchanged. An explicitly
requested sidecar is still available.

[History cases](history.json) exercise status transitions in both Neovim and
the JavaScript validator. Browser and Node resolution now use the same source
and run all resolution cases, including older fixtures marked `editor: false`.

    node --test tests/test_annotation_contract.cjs tests/test_contract.cjs tests/test_resolver.cjs tests/test_storage.cjs
    nvim --headless -u NONE -i NONE -l tests/test_neovim.lua

[Payload cases](payloads.json) edit a valid 2.1.0 payload and state whether the
result is valid in 2.1.0 and 2.0.0. The `raw` cases check JSON parsing.
[Section cases](sections.json) give the heading a producer must record for the
last occurrence of the selected text. The JavaScript and Neovim tests run both.

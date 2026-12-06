# Annotation conformance fixtures

[Resolution cases](resolution.json) contain a searchable Markdown body and an
active entry. To validate a whole payload, supply the entry ID, matching
operation kind, timestamps, and a single initial created event. The expected
result includes the state, relocation flag, unattended-write eligibility, and
ordered candidates with their purpose and half-open Unicode code-point offsets.
Read-only resolution must leave the input unchanged. A completion candidate
never authorizes another application of the proposed edit.

[Embedded write cases](embedded.json) all use the same schema-valid payload
with an empty entries array. With successful cases, the saved representation
must recover the exact original body and payload. With failures, the writer
must report the embedding error and leave the source unchanged. An explicitly
requested sidecar is still available.

Run the bundled editor's cases with Node 18 or later.

    node --test tests/test_annotation_contract.cjs

Resolution cases with an `editor` value of `false` exercise normative
normalization behavior beyond the lightweight browser resolver. They remain
fixtures for conforming resolvers.

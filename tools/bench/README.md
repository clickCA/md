# tools/bench/

Performance budget only: `budget.txt` maps each `make bench` phase to
a millisecond ceiling. The nightly `bench-check` gate fails when a
phase regresses past its budget. The benchmark itself is the
`vault-cli bench` binary in `core/vault-core` (see `make bench`).

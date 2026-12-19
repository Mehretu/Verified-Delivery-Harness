# RESULTS

> Auto-computed strictly from raw files in `ledger/stages.jsonl`, `ledger/gates/`, and `deliveries/*.jsonl` via `npm run generate-docs`.

## Stage Performance & Cost Summary

| Stage | Runs | Total Time (s) | Avg Time (s) | Prompt Tokens | Completion Tokens | Cost (USD) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `discover` | 13 | 790.810 | 60.832 | 56115 | 2422 | $0.000481 |
| `deploy` | 11 | 66.388 | 6.035 | 0 | 0 | $0.000000 |
| `change_over` | 9 | 21.003 | 2.334 | 0 | 0 | $0.000000 |
| `mold` | 5 | 12.384 | 2.477 | 18257 | 3377 | $0.001006 |
| `plan` | 5 | 9.957 | 1.991 | 14338 | 1486 | $0.000615 |
| `implement` | 5 | 33.103 | 6.621 | 23111 | 3794 | $0.001417 |
| `examine_and_gate` | 7 | 132.835 | 18.976 | 23785 | 7583 | $0.002646 |
| `implement_repair` | 3 | 18.229 | 6.076 | 14287 | 5656 | $0.002313 |

## Change-Over Summary

| Product | Run ID | Order ID | Outcome | Duration (s) | Commit SHA |
| :--- | :--- | :--- | :--- | ---: | :--- |
| `contract-check-shop-01a27dce` | `01a27dce-0c68-7390-aedb-675a3fd20e66` | `check-change-1` | `released_1.1.0` | 0.010 | `7294f7729803a966fdc533b2f1fbcb8dcacdefd4` |
| `halden-trail-01a27df8` | `01a27df8-9168-77e8-8d67-2fa6b199bbfd` | `halden-change-1` | `released_1.1.0` | 0.010 | `165d6b3b1fa716765e3d19ebef5d73febe91357b` |
| `contract-check-shop-01a27e6b` | `01a27e6b-130c-74fd-adfd-ebb2ddd48559` | `check-change-1` | `released_1.1.0` | 0.010 | `83b09f4ed3fa1d22a889dcf74fcdb3e516ed535e` |
| `contract-check-shop-01a27ee7` | `01a27ee7-46e5-715d-b248-7e1d0922f168` | `check-change-1` | `released_1.1.0` | 0.010 | `fae8a1f310934cd0fcb0fe8c5fa8f4c64869fe78` |
| `contract-check-shop-01a27efa` | `01a27efa-8d2c-71a8-8796-4d3b8209267d` | `check-change-1` | `released_1.1.0` | 0.010 | `bf32d81f7dc049a0bf96497b7b876d0d975408a7` |
| `halden-trail-01a27efd` | `01a27efd-6e50-7058-89c1-f3b44bf7d4f3` | `halden-change-1` | `released_1.1.0` | 0.010 | `4599489442b839ea0aa62402954b0ccffc9f39d0` |
| `contract-check-shop-01a27f41` | `01a27f41-439a-76ad-bd2b-9de981848fb7` | `check-change-1` | `released_1.1.0` | 0.010 | `9074591a45a15b6f376a65a7e96c4249c5a212e8` |
| `halden-trail-01a27f46` | `01a27f46-6f7b-738b-ae84-c3eb6f0416bc` | `halden-change-1` | `released_1.1.0` | 0.010 | `38375af4374881b1994c1ff7ef278b34dfcb5277` |
| `contract-check-shop-01a28852` | `01a28852-d37f-7430-9150-c72790a450e3` | `check-change-1` | `released_1.1.0` | 20.923 | `15defb3f4c6002ee40c22de4ea2c8219b8483964` |

## Delivery Throughput & Latency by Run

| Run File | Deliveries | Handled | Deferred | Rejected | Avg Latency (ms) | Versions Served |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `deliveries/01a27dce-0c68-7390-aedb-675a3fd20e66.jsonl` | 3 | 3 | 0 | 0 | 1.0 | 1.0.0, 1.1.0 |
| `deliveries/01a27e6b-130c-74fd-adfd-ebb2ddd48559.jsonl` | 3 | 3 | 0 | 0 | 1.0 | 1.0.0, 1.1.0 |
| `deliveries/01a27e6c-504f-7614-b1b5-aa36b17a71ab.jsonl` | 14 | 14 | 0 | 0 | 70955.5 | 1.0.0 |
| `deliveries/01a27ee7-46e5-715d-b248-7e1d0922f168.jsonl` | 3 | 3 | 0 | 0 | 1.3 | 1.0.0, 1.1.0 |
| `deliveries/01a27efa-8d2c-71a8-8796-4d3b8209267d.jsonl` | 3 | 3 | 0 | 0 | 1.0 | 1.0.0, 1.1.0 |
| `deliveries/01a27efd-6e50-7058-89c1-f3b44bf7d4f3.jsonl` | 47 | 42 | 5 | 0 | 10756.5 | 1.0.0, 1.1.0 |
| `deliveries/01a27f41-439a-76ad-bd2b-9de981848fb7.jsonl` | 3 | 3 | 0 | 0 | 2.0 | 1.0.0, 1.1.0 |
| `deliveries/01a27f46-6f7b-738b-ae84-c3eb6f0416bc.jsonl` | 47 | 42 | 5 | 0 | 12585.3 | 1.0.0, 1.1.0 |
| `deliveries/01a28852-d37f-7430-9150-c72790a450e3.jsonl` | 3 | 3 | 0 | 0 | 2651.0 | 1.0.0 |
| `deliveries/01a28d18-e0bd-74a6-b5ac-c9da5dc290df.jsonl` | 3 | 3 | 0 | 0 | 14672.3 | 1.0.0 |
| `deliveries/check-run_id.jsonl` | 2 | 2 | 0 | 0 | 2.0 | 1.0.0, 1.1.0 |
| `deliveries/unknown.jsonl` | 1 | 1 | 0 | 0 | 4.0 | 1.0.0 |

## Examiner Gate & Mutation Proof Records

| Gate File | Product | Version | Passed | Practice Reset | Mutants Caught |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ledger/gates/contract-check-shop-01a28852_1.0.0.json` | `contract-check-shop-01a28852` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a28852_1.1.0.json` | `contract-check-shop-01a28852` | `1.1.0` | FAIL | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a2887b_1.0.0.json` | `contract-check-shop-01a2887b` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a28d18_1.0.0.json` | `contract-check-shop-01a28d18` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28d2a_1.0.0.json` | `larkspur-pantry-01a28d2a` | `1.0.0` | FAIL | ok | 2/2 |

## Model Usage Breakdown (`data/harness.db` -> `llm_usage`)

| Run ID | Stage | Model | Calls | Prompt Tokens | Completion Tokens | Cost (USD) |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: |
| `01a27e6b-130c-74fd-adfd-ebb2ddd48559` | `discover` | `gemini-3.5-flash-lite` | 2 | 2112 | 90 | $0.000000 |
| `01a27e6c-504f-7614-b1b5-aa36b17a71ab` | `deliver_extract` | `gemini-3.5-flash-lite` | 15 | 5490 | 1860 | $0.000000 |
| `01a27e6c-504f-7614-b1b5-aa36b17a71ab` | `discover` | `gemini-3.5-flash-lite` | 5 | 9347 | 206 | $0.000000 |
| `01a27ee7-46e5-715d-b248-7e1d0922f168` | `discover` | `gemini-3.5-flash-lite` | 5 | 5554 | 255 | $0.000000 |
| `01a27efa-8d2c-71a8-8796-4d3b8209267d` | `discover` | `gemini-3.5-flash-lite` | 5 | 5575 | 331 | $0.000000 |
| `01a27efd-6e50-7058-89c1-f3b44bf7d4f3` | `deliver_extract` | `gemini-3.5-flash-lite` | 42 | 16255 | 5567 | $0.000000 |
| `01a27efd-6e50-7058-89c1-f3b44bf7d4f3` | `discover` | `gemini-3.5-flash-lite` | 5 | 12931 | 520 | $0.000000 |
| `01a27f41-439a-76ad-bd2b-9de981848fb7` | `discover` | `gemini-3.5-flash-lite` | 3 | 2881 | 79 | $0.000000 |
| `01a27f46-6f7b-738b-ae84-c3eb6f0416bc` | `deliver_extract` | `gemini-3.1-flash-lite` | 17 | 7321 | 2251 | $0.000000 |
| `01a27f46-6f7b-738b-ae84-c3eb6f0416bc` | `deliver_extract` | `gemini-3.5-flash-lite` | 23 | 9778 | 3056 | $0.000000 |
| `01a27f46-6f7b-738b-ae84-c3eb6f0416bc` | `discover` | `gemini-3.5-flash-lite` | 3 | 7827 | 385 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `discover` | `gemini-3.5-flash-lite` | 3 | 2883 | 76 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `examine_and_gate` | `gemini-3.5-flash-lite` | 2 | 5858 | 1244 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `implement` | `gemini-3.1-flash-lite` | 2 | 8256 | 1240 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `implement_repair` | `gemini-3.1-flash-lite` | 1 | 1966 | 663 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `mold` | `gemini-3.1-flash-lite` | 2 | 6933 | 1046 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `plan` | `gemini-3.1-flash-lite` | 1 | 3119 | 383 | $0.000000 |
| `01a28852-d37f-7430-9150-c72790a450e3` | `refund_extraction` | `gemini-3.5-flash-lite` | 2 | 74 | 33 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `discover` | `gemini-3.5-flash-lite` | 2 | 1882 | 44 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `examine_and_gate` | `gemini-3.5-flash-lite` | 2 | 6318 | 2870 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `implement` | `gemini-3.1-flash-lite` | 1 | 4539 | 796 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `implement_repair` | `gemini-3.1-flash-lite` | 1 | 5154 | 1002 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `mold` | `gemini-3.1-flash-lite` | 1 | 3236 | 584 | $0.000000 |
| `01a2887b-5ebc-77db-9018-e6ca6d18f019` | `plan` | `gemini-3.1-flash-lite` | 1 | 3224 | 394 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `discover` | `gemini-3.5-flash-lite` | 2 | 1882 | 44 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `examine_and_gate` | `gemini-3.5-flash-lite` | 1 | 3057 | 669 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `implement` | `gemini-3.1-flash-lite` | 1 | 4516 | 846 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `mold` | `gemini-3.1-flash-lite` | 1 | 3236 | 444 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `plan` | `gemini-3.1-flash-lite` | 1 | 3122 | 389 | $0.000000 |
| `01a28d18-e0bd-74a6-b5ac-c9da5dc290df` | `policy_check` | `gemini-3.5-flash-lite` | 2 | 100 | 93 | $0.000000 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `discover` | `google/gemini-2.5-flash-lite` | 2 | 3241 | 392 | $0.000481 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `examine_and_gate` | `openai/gpt-4o-mini` | 2 | 8552 | 2800 | $0.002646 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `implement` | `openai/gpt-4o-mini` | 1 | 5800 | 912 | $0.001417 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `implement_repair` | `google/gemini-2.5-flash-lite` | 1 | 7167 | 3991 | $0.002313 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `mold` | `google/gemini-2.5-flash-lite` | 1 | 4852 | 1303 | $0.001006 |
| `01a28d2a-eab1-76f3-8420-faad64fc38bb` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 4873 | 320 | $0.000615 |

## Recorded Routing Decisions & Reasons (`config/routing.json`)

| Routing Change | Reason | Verification Source |
| :--- | :--- | :--- |
| Primary `gemini-3.5-flash-lite` + fallback (`gemini-3.1-flash-lite`, `gemini-3-flash-preview`) | Mitigates transient HTTP 503/429 model overload spikes under delivery bursts without falling back immediately to regex. | See `llm_usage` table above for actual calls served per model (`01a27f46-*` vs `01a27efd-*`). |
| Stage-aware OpenRouter split (`openai/gpt-4o-mini` for `implement`, `implement_repair`, `examine_and_gate`; `google/gemini-2.5-flash-lite` for compact stages) + `max_tokens: 8192` | Avoids `gemini-2.5-flash-lite` JSON truncation/corruption on large worker code and Examiner suites observed in run `01a28d2a` while keeping full run cost < $0.01 inside the $3/week cap. | Verified in `ledger/stages.jsonl` (`01a28d2a`), `src/services/llm.service.ts`, and `tests/llm-fallback.test.ts`. |
| Dual-channel `poll` vs `reply` Relay clients in `RelayService` | Prevents `endpoint_inbox_ack` and `endpoint_reply` from blocking behind 15s `endpoint_inbox_next` long-polls. | Verified via `deliveries/*.jsonl` completion timestamps. |
| Separate `examine_and_gate` model route (`gemini-3.5-flash-lite` / `openai/gpt-4o-mini` on OpenRouter) | Prevents builder self-grading by generating isolated holdouts in `holdouts/` strictly from Mold + tool schemas. | Verified via `ledger/gates/*.json` and `tests/factory-pipeline.test.ts`. |

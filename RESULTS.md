# RESULTS

> Auto-computed strictly from raw files in `ledger/stages.jsonl`, `ledger/gates/`, and `deliveries/*.jsonl` via `npm run generate-docs`.

## Stage Performance & Cost Summary

| Stage | Runs | Total Time (s) | Avg Time (s) | Prompt Tokens | Completion Tokens | Cost (USD) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `discover` | 21 | 2569.268 | 122.346 | 145543 | 9096 | $0.014475 |
| `deploy` | 15 | 1072.061 | 71.471 | 0 | 0 | $0.000000 |
| `change_over` | 10 | 852.382 | 85.238 | 0 | 0 | $0.000000 |
| `mold` | 16 | 76.459 | 4.779 | 85047 | 24342 | $0.016071 |
| `plan` | 16 | 23.983 | 1.499 | 52349 | 5027 | $0.005833 |
| `implement` | 16 | 824.605 | 51.538 | 362468 | 113502 | $0.091683 |
| `examine_and_gate` | 44 | 994.298 | 22.598 | 205337 | 78169 | $0.062506 |
| `implement_repair` | 29 | 1978.231 | 68.215 | 955346 | 361310 | $0.231743 |

## Change-Over Summary

| Product | Run ID | Order ID | Outcome | Duration (s) | Change Build+Cutover Cost (USD) | Commit SHA |
| :--- | :--- | :--- | :--- | ---: | ---: | :--- |
| `contract-check-shop-01a27dce` | `01a27dce-0c68-7390-aedb-675a3fd20e66` | `check-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `7294f7729803a966fdc533b2f1fbcb8dcacdefd4` |
| `halden-trail-01a27df8` | `01a27df8-9168-77e8-8d67-2fa6b199bbfd` | `halden-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `165d6b3b1fa716765e3d19ebef5d73febe91357b` |
| `contract-check-shop-01a27e6b` | `01a27e6b-130c-74fd-adfd-ebb2ddd48559` | `check-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `83b09f4ed3fa1d22a889dcf74fcdb3e516ed535e` |
| `contract-check-shop-01a27ee7` | `01a27ee7-46e5-715d-b248-7e1d0922f168` | `check-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `fae8a1f310934cd0fcb0fe8c5fa8f4c64869fe78` |
| `contract-check-shop-01a27efa` | `01a27efa-8d2c-71a8-8796-4d3b8209267d` | `check-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `bf32d81f7dc049a0bf96497b7b876d0d975408a7` |
| `halden-trail-01a27efd` | `01a27efd-6e50-7058-89c1-f3b44bf7d4f3` | `halden-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `4599489442b839ea0aa62402954b0ccffc9f39d0` |
| `contract-check-shop-01a27f41` | `01a27f41-439a-76ad-bd2b-9de981848fb7` | `check-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `9074591a45a15b6f376a65a7e96c4249c5a212e8` |
| `halden-trail-01a27f46` | `01a27f46-6f7b-738b-ae84-c3eb6f0416bc` | `halden-change-1` | `released_1.1.0` | 0.010 | $0.000000 | `38375af4374881b1994c1ff7ef278b34dfcb5277` |
| `contract-check-shop-01a28852` | `01a28852-d37f-7430-9150-c72790a450e3` | `check-change-1` | `released_1.1.0` | 20.923 | $0.000000 | `15defb3f4c6002ee40c22de4ea2c8219b8483964` |
| `larkspur-pantry-01a29017` | `01a29017-a582-770e-8b54-43843756384e` | `larkspur-change-1` | `released_1.1.0` | 831.379 | $0.068037 | `d72bee68b786ab8e8c59e48077e9c9f29c81cc4f` |

## Delivery Throughput, Latency & Cost by Run

| Run File | Deliveries | Handled | Deferred | Rejected | Avg Latency (ms) | Total Delivery LLM Cost | Avg Cost / Delivery | Versions Served |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `deliveries/01a27dce-0c68-7390-aedb-675a3fd20e66.jsonl` | 3 | 3 | 0 | 0 | 1.0 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/01a27e6b-130c-74fd-adfd-ebb2ddd48559.jsonl` | 3 | 3 | 0 | 0 | 1.0 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/01a27e6c-504f-7614-b1b5-aa36b17a71ab.jsonl` | 14 | 14 | 0 | 0 | 70955.5 | $0.000000 | $0.000000 | 1.0.0 |
| `deliveries/01a27ee7-46e5-715d-b248-7e1d0922f168.jsonl` | 3 | 3 | 0 | 0 | 1.3 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/01a27efa-8d2c-71a8-8796-4d3b8209267d.jsonl` | 3 | 3 | 0 | 0 | 1.0 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/01a27efd-6e50-7058-89c1-f3b44bf7d4f3.jsonl` | 47 | 42 | 5 | 0 | 10756.5 | $0.000000 | $0.000000 | 1.0.0, 1.1.0 |
| `deliveries/01a27f41-439a-76ad-bd2b-9de981848fb7.jsonl` | 3 | 3 | 0 | 0 | 2.0 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/01a27f46-6f7b-738b-ae84-c3eb6f0416bc.jsonl` | 47 | 42 | 5 | 0 | 12585.3 | $0.000000 | $0.000000 | 1.0.0, 1.1.0 |
| `deliveries/01a28852-d37f-7430-9150-c72790a450e3.jsonl` | 3 | 3 | 0 | 0 | 2651.0 | $0.000000 | $0.000000 | 1.0.0 |
| `deliveries/01a28d18-e0bd-74a6-b5ac-c9da5dc290df.jsonl` | 3 | 3 | 0 | 0 | 14672.3 | $0.000000 | $0.000000 | 1.0.0 |
| `deliveries/01a28f20-4941-7171-95b8-92e90559a264.jsonl` | 1 | 1 | 0 | 0 | 5.0 | n/a | n/a | 1.0.0 |
| `deliveries/01a28f56-8615-7381-8102-5a2c5b6627d6.jsonl` | 136 | 7 | 0 | 129 | 9409.3 | $0.009765 | $0.000072 | 1.0.0 |
| `deliveries/01a29017-a582-770e-8b54-43843756384e.jsonl` | 309 | 295 | 14 | 0 | 5219.3 | $0.021655 | $0.000070 | 1.0.0, 1.1.0 |
| `deliveries/01a2916f-790d-70f9-a1c1-36d12ae8fa9f.jsonl` | 309 | 309 | 0 | 0 | 5301.2 | $0.021655 | $0.000070 | 1.0.0 |
| `deliveries/check-run_id.jsonl` | 2 | 2 | 0 | 0 | 2.0 | n/a | n/a | 1.0.0, 1.1.0 |
| `deliveries/unknown.jsonl` | 1 | 1 | 0 | 0 | 4.0 | n/a | n/a | 1.0.0 |

## Examiner Gate & Mutation Proof Records

| Gate File | Product | Version | Passed | Practice Reset | Mutants Caught |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ledger/gates/contract-check-shop-01a28852_1.0.0.json` | `contract-check-shop-01a28852` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a28852_1.1.0.json` | `contract-check-shop-01a28852` | `1.1.0` | FAIL | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a2887b_1.0.0.json` | `contract-check-shop-01a2887b` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/contract-check-shop-01a28d18_1.0.0.json` | `contract-check-shop-01a28d18` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28d2a_1.0.0.json` | `larkspur-pantry-01a28d2a` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28ed5_1.0.0.json` | `larkspur-pantry-01a28ed5` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28ee3_1.0.0.json` | `larkspur-pantry-01a28ee3` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28f01_1.0.0.json` | `larkspur-pantry-01a28f01` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28f20_1.0.0.json` | `larkspur-pantry-01a28f20` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28f56_1.0.0.json` | `larkspur-pantry-01a28f56` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28f56_1.1.0.json` | `larkspur-pantry-01a28f56` | `1.1.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a28fe5_1.0.0.json` | `larkspur-pantry-01a28fe5` | `1.0.0` | FAIL | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a29017_1.0.0.json` | `larkspur-pantry-01a29017` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a29017_1.1.0.json` | `larkspur-pantry-01a29017` | `1.1.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a2916f_1.0.0.json` | `larkspur-pantry-01a2916f` | `1.0.0` | PASS | ok | 2/2 |
| `ledger/gates/larkspur-pantry-01a2916f_1.1.0.json` | `larkspur-pantry-01a2916f` | `1.1.0` | FAIL | ok | 2/2 |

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
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `discover` | `google/gemini-2.5-flash-lite` | 2 | 4473 | 462 | $0.000632 |
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `examine_and_gate` | `openai/gpt-4o-mini` | 2 | 10362 | 1504 | $0.002073 |
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `implement` | `openai/gpt-4o-mini` | 1 | 7189 | 1534 | $0.001999 |
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `implement_repair` | `openai/gpt-4o-mini` | 2 | 18006 | 3450 | $0.004627 |
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `mold` | `google/gemini-2.5-flash-lite` | 1 | 4995 | 2395 | $0.001458 |
| `01a28ed5-f9f4-7008-a6c4-25e182f08324` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5610 | 318 | $0.000688 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `discover` | `google/gemini-2.5-flash-lite` | 4 | 10653 | 16702 | $0.007746 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `discover` | `openai/gpt-4o-mini` | 2 | 4975 | 334 | $0.000947 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `examine_and_gate` | `openai/gpt-4o-mini` | 4 | 18232 | 1928 | $0.002912 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `implement` | `openai/gpt-4o-mini` | 1 | 7168 | 2061 | $0.002158 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `implement_repair` | `openai/gpt-4o-mini` | 7 | 62329 | 15019 | $0.014895 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `mold` | `google/gemini-2.5-flash-lite` | 1 | 5786 | 1368 | $0.001126 |
| `01a28ee3-1e40-7150-bb79-0e5c6e655416` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 4928 | 1427 | $0.001064 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `discover` | `google/gemini-2.5-flash-lite` | 4 | 10921 | 8810 | $0.004616 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `discover` | `openai/gpt-4o-mini` | 1 | 2296 | 173 | $0.000448 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `examine_and_gate` | `openai/gpt-4o-mini` | 4 | 21104 | 8743 | $0.007231 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `implement` | `openai/gpt-4o-mini` | 1 | 7377 | 2011 | $0.002160 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `implement_repair` | `google/gemini-2.5-flash-lite` | 3 | 36675 | 15564 | $0.008428 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `implement_repair` | `openai/gpt-4o-mini` | 4 | 46415 | 16096 | $0.014748 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `mold` | `google/gemini-2.5-flash-lite` | 1 | 6025 | 2439 | $0.001578 |
| `01a28f01-6d01-709c-89f7-c942ecad73ed` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5726 | 243 | $0.000670 |
| `01a28f20-4941-7171-95b8-92e90559a264` | `discover` | `google/gemini-2.5-flash-lite` | 3 | 6956 | 407 | $0.000858 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `discover` | `google/gemini-2.5-flash-lite` | 4 | 10943 | 8722 | $0.004583 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `discover` | `openai/gpt-4o-mini` | 1 | 2296 | 170 | $0.000446 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `examine_and_gate` | `openai/gpt-4o-mini` | 6 | 29996 | 8957 | $0.008386 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `implement` | `openai/gpt-4o-mini` | 2 | 18086 | 4879 | $0.005640 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `implement_repair` | `google/gemini-2.5-flash-lite` | 3 | 34185 | 12133 | $0.007265 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `implement_repair` | `openai/gpt-4o-mini` | 5 | 52015 | 14252 | $0.014443 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `mold` | `google/gemini-2.5-flash-lite` | 2 | 13655 | 4068 | $0.002993 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5390 | 261 | $0.000643 |
| `01a28f56-8615-7381-8102-5a2c5b6627d6` | `ticket_extract` | `google/gemini-2.5-flash-lite` | 172 | 13723 | 20981 | $0.009765 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `discover` | `google/gemini-2.5-flash-lite` | 6 | 19652 | 34034 | $0.015579 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `discover` | `openai/gpt-4o-mini` | 4 | 12497 | 707 | $0.002299 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `examine_and_gate` | `openai/gpt-4o-mini` | 4 | 20168 | 8798 | $0.007181 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `implement` | `openai/gpt-4o-mini` | 1 | 8160 | 1736 | $0.002266 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `implement_repair` | `google/gemini-2.5-flash-lite` | 4 | 51891 | 19260 | $0.010329 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `implement_repair` | `openai/gpt-4o-mini` | 4 | 47533 | 14862 | $0.014271 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `mold` | `google/gemini-2.5-flash-lite` | 1 | 7197 | 2037 | $0.001535 |
| `01a28fe5-62ac-703a-b3d7-c7b217d42e9c` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5513 | 791 | $0.000868 |
| `01a29017-a582-770e-8b54-43843756384e` | `discover` | `google/gemini-2.5-flash-lite` | 6 | 20195 | 41160 | $0.018483 |
| `01a29017-a582-770e-8b54-43843756384e` | `discover` | `openai/gpt-4o-mini` | 5 | 17110 | 729 | $0.003004 |
| `01a29017-a582-770e-8b54-43843756384e` | `examine_and_gate` | `openai/gpt-4o-mini` | 5 | 25648 | 11899 | $0.009835 |
| `01a29017-a582-770e-8b54-43843756384e` | `implement` | `openai/gpt-4o-mini` | 2 | 22407 | 7466 | $0.006583 |
| `01a29017-a582-770e-8b54-43843756384e` | `implement_repair` | `google/gemini-2.5-flash-lite` | 12 | 181316 | 74563 | $0.038790 |
| `01a29017-a582-770e-8b54-43843756384e` | `implement_repair` | `openai/gpt-4o-mini` | 6 | 81809 | 27664 | $0.024723 |
| `01a29017-a582-770e-8b54-43843756384e` | `mold` | `google/gemini-2.5-flash-lite` | 2 | 16509 | 4401 | $0.003411 |
| `01a29017-a582-770e-8b54-43843756384e` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5452 | 249 | $0.000645 |
| `01a29017-a582-770e-8b54-43843756384e` | `ticket_extract` | `google/gemini-2.5-flash-lite` | 310 | 31821 | 46182 | $0.021655 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `discover` | `google/gemini-2.5-flash-lite` | 3 | 7768 | 646 | $0.001035 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `examine_and_gate` | `openai/gpt-4o-mini` | 11 | 56042 | 28757 | $0.022243 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `implement` | `openai/gpt-4o-mini` | 2 | 23675 | 8872 | $0.008577 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `implement_repair` | `google/gemini-2.5-flash-lite` | 27 | 407073 | 168252 | $0.086104 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `implement_repair` | `openai/gpt-4o-mini` | 12 | 167107 | 55688 | $0.051692 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `mold` | `google/gemini-2.5-flash-lite` | 2 | 12623 | 4257 | $0.002965 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `plan` | `google/gemini-2.5-flash-lite` | 1 | 5392 | 252 | $0.000640 |
| `01a2916f-790d-70f9-a1c1-36d12ae8fa9f` | `ticket_extract` | `google/gemini-2.5-flash-lite` | 310 | 31821 | 46182 | $0.021655 |

## Recorded Routing Decisions, Controlled Comparisons & Confounders (`config/routing.json`)

> **Methodological Note:** Pairs 1–2 hold prompts/harness code fixed to isolate a single routing change. Pair 3 is observational across sequential runs where prompt/pre-gate fixes also shipped alongside OpenRouter model routing, so gate improvements reflect the combined change rather than model routing alone.

| Comparison (Isolated vs. Observational) | Routing Change & Reason | Gate / Error Impact | Latency Impact | Cost Impact |
| :--- | :--- | :--- | ---: | ---: |
| **A/B 1 (Isolated — Same Halden Policy Engine):** Baseline single-key `01a27e6c` vs. Multi-key fallback `01a27efd` | Added Gemini multi-key rotation + fallback (`gemini-3.5-flash-lite` -> `gemini-3.1-flash-lite`) to ride through 503/429 bursts without regex fallback. | Zero regex fallbacks; handled 47 vs. 14 deliveries (0 rejected) | `70955.5 ms` -> `10756.5 ms` | $0.000000 -> $0.000000 |
| **A/B 2 (Isolated — Same Code, Same Shift `01a27f46`):** `gemini-3.5-flash-lite` vs. `gemini-3.1-flash-lite` on `deliver_extract` | Isolated automatic failover mid-shift during Gemini 503 overload spikes (47 Halden deliveries). | 0 failed deliveries; 23 + 17 extraction calls served seamlessly | `12585.3 ms` avg across 47 deliveries | $0.000000 ($0.000000 free tier) |
| **Obs 3 (Combined Routing + Pre-Gate Hardening):** `01a28d2a` -> `01a29017` / `01a2916f` | Split heavy code/gate stages (`implement`, `implement_repair`, `examine_and_gate`) to `openai/gpt-4o-mini` (`max_tokens: 8192`) + compact stages to `google/gemini-2.5-flash-lite` to stop JSON truncation, alongside pre-gate prompt/worker fixes. | `01a28d2a`: 1.0.0:FAIL -> `01a29017`: 1.0.0:PASS, 1.1.0:PASS; `01a2916f`: 1.0.0:PASS, 1.1.0:FAIL | Stage time `198.1 s` -> `2096.7 s`; delivery `5219.3 ms` (`01a29017`), `5301.2 ms` (`01a2916f`) | Stages `$0.008479` -> `$0.087304` (`01a29017`), `$0.173256` (`01a2916f`); deliv extract `$0.021655` (`$0.000070`/deliv) |
| **Architecture Choice (Dual Relay + Isolated Examiner)** | Dedicated `poll` vs. `reply` Relay clients prevent 15s long-polls blocking ACKs; Examiner receives only Mold + schemas (90s timeout). | All recorded gates run `practice_reset` + 2/2 mutants (`ledger/gates/*.json`). | 0 Relay ACK misses across 309-delivery shifts | Examiner gate avg `22.6s` (`$0.062506` across 44 runs) |

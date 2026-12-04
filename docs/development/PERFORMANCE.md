# Local inference performance

> **Paths in this document are as they were when written.** On 2026-12-04 the repository
> was reorganised; the table of moves is in [`HANDOFF.md`](../../HANDOFF.md).

These are measured timings from real Japanese and simplified Chinese comic
images using the local API pipeline. The first request and cache used temporary
SQLite databases; the normal application cache was not touched.

| Language | Mode | Resolution | First request | Warm repeat | Cache hit | Preprocess | OCR stage | Translation |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Japanese (`ja`) | Explicit | 436 × 654 | 12,751.77 ms | 1,584.73 ms | 49.34 ms | 24.08 ms | 587.40 ms | 10,847.15 ms |
| Chinese, simplified (`zh-Hans`) | Explicit | 773 × 356 | 6,877.85 ms | 793.87 ms | 26.37 ms | 13.84 ms | 319.79 ms | 5,812.01 ms |
| Korean (`ko`) | Explicit | 486 × 297 | Not run | Not run | Not run | Not run | Not run | Not run |

The Japanese image produced two regions; both translations had `ok` status.
The first request loaded the Japanese PaddleOCR reader in 1,221.56 ms and the
Marian translation model in 2,372.15 ms. The Chinese image also produced two
regions with `ok` status; its first request loaded the simplified Chinese
PaddleOCR reader in 684.11 ms and its Marian model in 1,337.84 ms. Warm repeats
reported zero model-load time. Cache hits bypassed OCR and translation, returned
matching region text/language/status/bounding boxes, and reported zero
inference timings.

Execution was CPU-only (`use_gpu=False`) with Python 3.11.0, PyTorch
2.5.1+cu121, and PaddlePaddle 3.0.0. The local model identifiers were
`PaddleOCR` Japanese recognition/detection/classification assets and
`Helsinki-NLP/opus-mt-ja-en` and `Helsinki-NLP/opus-mt-zh-en` (MarianMT). The
table is one observed run per scenario on one image, not a statistical
performance claim. The first request means the first request in that process;
model load is reported separately and it is not an operating-system cold-start
measurement.

## Auto mode (measured 2026-10-01)

Auto mode, cache disabled, CPU only, one observed run per sample:

| Sample | Resolved language | Regions | Wall | OCR | Translation |
|---|---|---:|---:|---:|---:|
| Japanese 436 × 654 | `ja` | 2 | 27.7 s | 16.9 s | 10.7 s |
| Chinese, simplified 829 × 472 | `zh` | 4 | 15.0 s | 12.6 s | 2.5 s |
| Korean 451 × 335 | `ko` | 3 | 7.9 s | 5.4 s | 2.5 s |

Before auto mode ran one pass per distinct local model set, the same Chinese
sample took 49.6 s wall with 33.4 s in OCR: the shared `PP-OCRv6` recognizer was
run once for each of `ja`, `zh`, and `zh-Hant`. Auto remains slower than an
explicit language because it still runs every installed model family (here the
`PP-OCRv6` set and the Korean `PP-OCRv5` set).

## Python 3.13 / PaddleOCR 3.7 runtime (measured 2026-12-02)

`scripts/benchmark.py` on the upgraded environment (Python 3.13.15, PaddleOCR
3.7.0, PaddlePaddle 3.3.1, torch 2.15.0 CPU, transformers 5.25.0), CPU only, one
observed run per scenario, each in its own process with a temporary cache.
"First" is the first request in that process and includes model load (reported
separately); "warm" is the repeat of the same image.

| Mode | Sample | First | Warm | Cache hit | Preprocess | OCR (warm) | Translation (warm) | OCR load | Translation load |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `ja` explicit | 436 × 654, 2 regions | 26,383 ms | 11,313 ms | 45.9 ms | 24.8 ms | 9,597 ms | 1,698 ms | 4,043 ms | 2,382 ms |
| `zh-Hans` explicit | 773 × 356, 2 regions | 20,442 ms | 5,254 ms | 43.0 ms | 39.3 ms | 4,379 ms | 861 ms | 4,478 ms | 2,213 ms |
| `ko` explicit | 486 × 297, 3 regions | 23,850 ms | 7,730 ms | 48.9 ms | 22.4 ms | 6,134 ms | 1,585 ms | 3,212 ms | 2,970 ms |
| `auto` | Japanese 436 × 654 | 38,404 ms | 22,188 ms | 49.2 ms | 24.0 ms | 19,881 ms | 2,286 ms | 4,956 ms | 2,374 ms |
| `auto` | Chinese 773 × 356 | 28,724 ms | 12,071 ms | 40.1 ms | 25.6 ms | 11,210 ms | 846 ms | 5,078 ms | 2,351 ms |
| `auto` | Korean 486 × 297 | 26,292 ms | 8,158 ms | 40.8 ms | 26.4 ms | 6,970 ms | 1,178 ms | 5,061 ms | 2,995 ms |

All translations had `ok` status. This fills the Korean explicit row that was
"Not run" above.

**Regression against the first table (reported, not hidden).** Explicit Japanese
and Chinese are far slower than the Python 3.11 / PaddleOCR 2.9.1 measurements
at the top of this document: warm Japanese 1,585 ms → 11,313 ms (OCR stage
587 ms → 9,597 ms) and warm Chinese 794 ms → 5,254 ms (OCR stage 320 ms →
4,379 ms). The cause is the OCR runtime, not the Python version: PaddleOCR 3.x
runs the larger `PP-OCRv6_medium` detection and recognition models on CPU, while
2.9.1 ran its smaller bundled models. The auto-mode figures are in line with the
2026-10-01 auto table, which was already measured on PaddleOCR 3.x (Japanese
27.7 s wall then, 22.2 s warm / 38.4 s first now; Chinese 15.0 s then, 12.1 s
warm now; Korean 7.9 s then, 8.2 s warm now), so the upgrade did not make the
3.x path slower. Cache hits are unchanged (about 40–50 ms).

What was tried to recover the speed (2026-12-02):

- **oneDNN (`enable_mkldnn=True`): does not work.** PaddlePaddle 3.3.1 fails on the
  PP-OCRv6 and PP-OCRv5 models with `NotImplementedError: ConvertPirAttribute2Runtime
  Attribute not support [pir::ArrayAttribute<pir::DoubleAttribute>]`. This is why the
  reader is built with oneDNN off. Retry after a PaddlePaddle upgrade.
- **CPU threads: no gain.** Warm OCR for the Japanese sample was 7.7-8.1 s with the
  default thread count, 9.5-10.2 s with 4 threads and 8.1-8.4 s with 8 (12 cores).
- **Smaller local models: yes, as an opt-in profile.** `PP-OCRv6_small` and
  `PP-OCRv5_mobile_det` were installed out-of-band with the owner's approval (about
  42 MB in total, together with `PP-OCRv6_tiny`, which was rejected).

### Model comparison (warm OCR only, 21 Japanese/Chinese images, 5 Korean images)

| Model set | Total OCR time | Per image | Lines matching `medium` exactly | Mean character similarity |
|---|---:|---:|---:|---:|
| `PP-OCRv6_medium` (accurate) | 166.8 s | 7.9 s | baseline | baseline |
| `PP-OCRv6_small` (fast), Japanese | 44.5 s (all 21) | 2.1 s | 86.3% | 94.1% |
| `PP-OCRv6_small` (fast), Chinese | (same run) | | 66.7% | 96.0% |
| `PP-OCRv6_tiny` | 12.3 s | 0.6 s | Japanese 1.1%, Chinese 77.8% | Japanese 12.9%, Chinese 98.4% |
| Korean `PP-OCRv5_server_det` (accurate) | 17.8 s (5 images) | 3.6 s | baseline | baseline |
| Korean `PP-OCRv5_mobile_det` (fast) | 3.7 s (5 images) | 0.7 s | 88.9% | 95.7% |

"Matching" compares the rows the medium model read at 0.9 confidence or more with
the candidate's row over the same box. `medium` is the baseline, not ground truth.
Chinese differences are mostly punctuation width and a stray leading glyph; the
Japanese ones include real losses (`社長` to `社`, `その時間は` to `その時`,
`楽しみたいから` to `染しみたいから`), 4 missed lines and 5 extra rows over 95
trusted ones. The Korean mobile detector truncated one line (`평화로운 오후였다`
to `오후였다`). `tiny` was rejected: it reads Japanese as garbage. Because `small`
changes what is read, `fast` is opt-in (`ACT_OCR_PROFILE=fast`) and `accurate`
stays the default.

### `fast` profile end to end (benchmark, one run per scenario, CPU)

| Mode | Sample | First | Warm | Cache hit | OCR (warm) | Translation (warm) | Warm, accurate |
|---|---|---:|---:|---:|---:|---:|---:|
| `ja` explicit | 436 × 654, 3 regions | 18,926 ms | 4,831 ms | 37.7 ms | 2,059 ms | 2,758 ms | 11,313 ms |
| `zh-Hans` explicit | 773 × 356, 2 regions | 15,028 ms | 1,755 ms | 32.3 ms | 974 ms | 765 ms | 5,254 ms |
| `ko` explicit | 486 × 297, 3 regions | 16,473 ms | 2,253 ms | 33.9 ms | 1,171 ms | 1,074 ms | 7,730 ms |
| `auto` | Japanese 436 × 654, 3 regions | 22,982 ms | 7,776 ms | 38.4 ms | 5,032 ms | 2,721 ms | 22,188 ms |
| `auto` | Chinese 773 × 356, 2 regions | 16,869 ms | 2,636 ms | 37.5 ms | 1,882 ms | 737 ms | 12,071 ms |
| `auto` | Korean 486 × 297, 3 regions | 16,853 ms | 2,785 ms | 36.4 ms | 1,835 ms | 940 ms | 8,158 ms |

On the Japanese sample `fast` finds 3 regions where `accurate` finds 2, so the
profiles do not return identical output. Seen directly through the per-request
switch on the same page (2026-12-02): `fast` added a junk `200 B` region and read
`こね鉢！ そば用 じゃーーん` as "I'll see you soon." where `accurate` read
`こね鉢！！ そば用 44 じゃーーん` correctly. The Chinese and Korean samples came out
the same under both. Treat Fast mode as a speed/accuracy trade, not a free win. The old Python 3.11 / PaddleOCR 2.9.1
numbers at the top of this document (warm Japanese 1.6 s) are still faster than
either profile; `.venv-py311/` keeps that environment available.

## Phase 4.5 baseline

Phase 4.5 (advanced performance) continues to report cold request, warm request,
cache hit, auto mode, and explicit language separately. The two tables in this
document are the baseline that any candidate optimization — translation
batching across regions, persistent warm models, preprocessing reuse, parallel
preprocessing, and evaluated (not adopted) quantization, ONNX, or GPU execution
— must beat. No optimization is adopted without a measurement.

Korean and Chinese translation model files are present, and the Korean
translation and image checks now pass: the Korean recognizer
(`PP-OCRv5_server_det` + `korean_PP-OCRv5_mobile_rec`) was installed locally on
2026-10-01, so the Korean row in the first table can be filled in when that
scenario is next measured. Auto mode no longer requires every configured reader
to be present — it runs the readers whose local model files exist and skips the
rest — so auto timings are available and are reported in the section above.
No values are inferred for runs that were not performed.

## Phase 4.5: a whole chapter (measured 2026-12-03)

AMD Ryzen 5 5600H (6 cores, 12 threads), 15 GB RAM, CPU only, Python 3.13.15, PaddleOCR
3.7.0. `python scripts/benchmark.py datas/japanes --chapter --source ja --profile accurate
--output <file>` reads the folder once as a new chapter, then again as a reload, with a
temporary cache. 12 pages (110 regions in accurate mode, 91 in fast); images below the
backend's minimum size are skipped. One observed run per row. The samples are small
screenshots, so full-size pages will be slower.

"Median page" and "p95" exclude the first page, which pays for model loading (13-18 s in
every mode, before and after). With 11 later pages, p95 is simply the slowest one.

| Mode | PaddlePaddle | Median page | p95 | OCR median | Translation median | Chapter | Peak memory |
|---|---|---:|---:|---:|---:|---:|---:|
| `ja`, accurate | 3.3.1 | 8.21 s | 30.1 s | 5.24 s | 2.94 s | 132 s | 1.7 GB |
| `ja`, accurate | 3.2.2 + oneDNN | 4.46 s | 18.3 s | 1.52 s | 3.14 s | 81 s | 2.5 GB |
| `ja`, fast | 3.3.1 | 3.32 s | 9.1 s | 1.33 s | 1.62 s | 62 s | 1.5 GB |
| `ja`, fast | 3.2.2 + oneDNN | 2.37 s | 7.8 s | 0.61 s | 1.72 s | 51 s | 2.0 GB |
| auto, accurate | 3.3.1 | 12.68 s | 40.4 s | 9.67 s | 2.90 s | 203 s | 3.1 GB |
| auto, accurate | 3.2.2 + oneDNN | 5.26 s | 14.3 s | 2.36 s | 2.99 s | 86 s | 2.7 GB |

Reload: all 12 pages came from the cache, 0.4-0.5 s for the whole chapter, in every mode.
"Peak memory" is the process's peak committed memory over the run.

`scripts/eval_samples.py` over all 26 samples (ja, ko, zh) reports **no output change**;
total OCR time fell from 161.8 s to 57.7 s.

### Adopted: oneDNN, on PaddlePaddle 3.2.2

- PaddlePaddle 3.3.1 cannot run these models with oneDNN
  (`ConvertPirAttribute2RuntimeAttribute not support`); `FLAGS_enable_pir_api=0`,
  `FLAGS_enable_pir_in_executor=0` and the old-IR engine option did not help. 3.2.2 can,
  and on two probe pages read the same text with the same confidences, about 5x faster.
- The oneDNN shape cache is set to 1. PaddleOCR's default of 10 kept the speed no better
  and cost gigabytes: OCR of all samples in auto mode took 66.7 s and peaked at 5.5 GB with
  10, against 65.1 s and 2.4 GB with 1, with identical text.
- 6 OCR CPU threads were slower than PaddleOCR's default 10 (81.0 s against 66.7 s).
- `ACT_OCR_ONEDNN=false` turns it off. If oneDNN itself fails, the backend retries without
  it and logs a warning.

### Measured, not adopted: translation

Translation is now most of a later page's time. All 132 sample texts, MarianMT alone:

| Setting | Total | Slowest page | Outputs changed |
|---|---:|---:|---:|
| current (6 beams) | 62.6 s | 15.6 s | - |
| int8 dynamic quantization | 67.5 s | 18.4 s | 59 of 132 |
| 4 beams | 51.1 s | 13.7 s | 20 |
| 2 beams | 29.7 s | 7.9 s | 43 |
| 1 beam | 15.5 s | 4.9 s | 69 |

- int8: rejected, no faster and different text.
- Fewer beams: a quality trade-off, so it is decided in 4.6 together with the model
  comparison, not here.
- Threads: in this isolated probe 4 threads beat 6 by 12-16% with identical text. In the
  real pipeline that comparison does not apply, because PyTorch reports **1** thread after
  an OCR pass. Setting 4 before each translation showed no gain in an alternating test, but
  the machine was busy at the time (CPU 100%: 7.6 s applied, 6.1 s left alone). Not adopted;
  worth repeating on an idle machine.

### Not done

- Downscaling very large images: not measured. The samples are all small.
- Two concurrent requests: not measured. The OCR readers are shared objects and each engine
  already uses several cores.
- Reusing preprocessing: it costs 25-40 ms per page, so there is little to gain.
- A cheaper no-text check: a page without text now costs only one detection pass.


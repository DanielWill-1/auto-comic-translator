# Translation model comparison (Phase 4.6)

> **Paths in this document are as they were when written.** On 2026-12-04 the repository
> was reorganised; the table of moves is in [`HANDOFF.md`](../../HANDOFF.md).

## Why we did not switch

| Alternative | Why not |
|---|---|
| FuguMT (ja) | The closest one: +1.0 chrF++ but -0.008 COMET, which is a tie, not an improvement. CC-BY-SA, and a second model to ship for one language. |
| ELAN-MT (ja) | Clearly worse than MarianMT (-10.8 chrF++). CC-BY-SA. |
| OPUS-MT big (zh) | Worse (-7.6 chrF++) and three times the download for Chinese. |
| OPUS-MT big (ko) | The published model is broken. |
| M2M100 418M | Worse in all three languages, 1.9 GB instead of 0.9 GB, about 2-3x slower, 3 GB of memory. |
| Qwen3.5 0.8B | Far too slow on this CPU. |
| Larger models (Hy-MT, NLLB, MADLAD, TranslateGemma, bigger Qwen) | Over the 2 GB download limit; some also have licenses we cannot use. Never run. |

**The comparison is closed** (owner, 2026-12-04). Its downloads (candidate models, the COMET
scorer and the scoring environment, about 6 GB) were deleted, and the tool
(`scripts/compare_translators.py`, its tests and `requirements-eval.txt`) was removed; the
last committed copy is in commit `c8f2104`.

## Decision rule — written 2026-12-04, before any candidate was run

A candidate replaces MarianMT **for one language** only if all of these hold on that language:

1. **Automatic quality, clearly better:** chrF++ at least **3.0 points** above MarianMT **and**
   COMET at least **0.02** above it, and for both the 95% bootstrap interval of the paired
   difference stays above zero.
2. **Blind review:** of the lines where the owner picks a side, the candidate wins at least
   **60%**.
3. **Cost:** translating a page-sized batch (10 lines) takes at most **1.5 times** as long as
   MarianMT in the same session, unless the owner accepts the slowdown.
4. **License:** Apache-2.0, MIT or CC-BY. CC-BY-SA is put to the owner. Non-commercial or
   custom restrictive licenses are measured for reference only.

5. **Download size** (added by the owner on 2026-12-04, before any challenger had run):
   the translation models a user must download, all three languages together, stay within
   **2 GB** (today about 0.9 GB). Users of the published project pay for every gigabyte.

Robustness on noise fragments (empty, untranslated or babbled output) is reported next to the
scores. If nothing clears the bar, MarianMT stays and the reasons are recorded here.

Scores from references the owner has not reviewed are **provisional**.

## Decision (2026-12-04)

- **MarianMT stays for Japanese, Korean and Chinese.** No candidate cleared the automatic
  quality bar, so none went to the blind review and no new provider was added (5.3 skipped).
- **MarianMT now uses 4 beams instead of 6** (owner decision). `ACT_TRANSLATION_BEAMS=6`
  restores the earlier output.
- **Joining sentences split across bubbles was measured and not built** (see below).
- **A glossary for names and terms was built** (see below).

All of this rests on references that Claude drafted and the owner has **not reviewed**.

## Reference set (local only, never committed: `.gitignore` ignores `data/` folders)

| Language | Lines | From the samples | Written by hand | Multi-bubble runs | Noise fragments |
|---|---|---|---|---|---|
| ja | 53 | 53 | 0 | 13 | 14 |
| ko | 50 | 4 | 46 | 4 | 5 |
| zh | 50 | 12 | 38 | 4 | 5 |

The samples hold only 4 Korean and 12 Chinese regions, so the rest were written to resemble
comic dialogue. Written lines are clean text with no OCR noise.

## Candidates (checked on Hugging Face, 2026-12-04)

| Candidate | Repository | License | State |
|---|---|---|---|
| marian, beam 6/4/2/1 | the app's models | Apache-2.0 / CC-BY-4.0 | scored and timed |
| fugumt (ja) | staka/fugumt-ja-en | CC-BY-SA-4.0 | scored |
| elan-bt (ja) | Mitsua/elan-mt-bt-ja-en | CC-BY-SA-4.0 | scored |
| opus-big (zh) | opus-mt-tc-bible-big-zhx-en | Apache-2.0 | scored |
| m2m100-418m | facebook/m2m100_418M | MIT | scored |
| qwen3.5-0.8b | Qwen/Qwen3.5-0.8B | Apache-2.0 | dropped: too slow on CPU |
| opus-big (ko) | opus-mt-tc-big-ko-en | CC-BY-4.0 | dropped: published model is broken |

- **Qwen3.5 0.8B** did not finish even the Japanese lines in over 13 minutes (3 threads, busy
  machine): `transformers` runs its linear-attention layers through a slow reference path on
  CPU. MarianMT needs seconds per page.
- **opus-mt-tc-big-ko-en:** in every published revision the vocabulary holds only 6670 of the
  32000 Korean source pieces, so Korean reaches the model as unknown tokens.
- **FuguMT:** without `renormalize_logits` its 12-beam search emits garbage (greedy search is
  fine). The scores below use that setting.

The downloads of the two dropped models were deleted on 2026-12-04.

Left out: `opus-mt-tc-big-ja-en` and `-zh-en` do not exist. **Over the 2 GB download limit:**
Hy-MT2 1.8B (4.1 GB), Hy-MT3 1.8B (3.6 GB), Qwen3.5 2B (4.6 GB), NLLB-200 600M (2.5 GB, also
non-commercial), M2M100 1.2B (5 GB), MADLAD-400 3B (11.8 GB), TranslateGemma 4B (8.6 GB, Gemma
license) and the larger Hy-MT, Qwen and Gemma models. LFM2-350M-ENJP-MT has a custom license.
No openly licensed manga-specific model in `transformers` format was found (the Sugoi uploads
seen are CTranslate2 conversions). A 4-bit (GGUF) build of an Apache-licensed 1.8B Hy-MT model
would likely fit the limit but needs a new runtime dependency: not tried; the owner decides.

## Results (provisional: references not reviewed)

chrF++ / COMET (`wmt22-comet-da`); higher is better. MarianMT is shown with the 6 beams it used
when the candidates were compared against it.

| Model | ja | ko | zh | Download |
|---|---|---|---|---|
| **MarianMT, 6 beams (baseline)** | **31.9 / 0.685** | **41.9 / 0.764** | **43.2 / 0.783** | about 0.9 GB, three models |
| fugumt | 32.9 / 0.677 | - | - | 0.12 GB for ja |
| elan-bt | 21.1 / 0.596 | - | - | 0.12 GB for ja |
| opus-big | - | - | 35.6 / 0.770 | 0.95 GB for zh |
| m2m100-418m | 23.1 / 0.628 | 27.6 / 0.708 | 34.9 / 0.716 | 1.9 GB, one model |

FuguMT is the closest: +1.0 chrF++ and -0.008 COMET on Japanese (the bar is +3.0 and +0.02).
It babbled on none of the 14 noise fragments (MarianMT: 1) and is CC-BY-SA.

### By kind of line (chrF++ / COMET)

| Language, model | dialogue | short | sfx | name | fragment |
|---|---|---|---|---|---|
| ja marian (6) | 35.4 / 0.717 | 61.6 / 0.863 | 1.7 / 0.564 | 15.5 / 0.436 | 15.7 / 0.604 |
| ja fugumt | 36.6 / 0.708 | 42.5 / 0.804 | 0.0 / 0.654 | 9.1 / 0.429 | 24.1 / 0.614 |
| ja elan-bt | 23.0 / 0.597 | 24.1 / 0.693 | 4.0 / 0.553 | 16.1 / 0.601 | 16.1 / 0.552 |
| ja m2m100 | 25.3 / 0.651 | 34.2 / 0.747 | 3.7 / 0.569 | 7.6 / 0.479 | 15.8 / 0.567 |
| ko marian (6) | 42.3 / 0.766 | 26.1 / 0.746 | 6.4 / 0.628 | 54.4 / 0.825 | 48.4 / 0.815 |
| ko m2m100 | 30.3 / 0.747 | 12.8 / 0.682 | 6.3 / 0.576 | 20.6 / 0.659 | 34.2 / 0.741 |
| zh marian (6) | 43.2 / 0.805 | 48.0 / 0.861 | 33.4 / 0.688 | 51.2 / 0.807 | 37.1 / 0.695 |
| zh opus-big | 34.0 / 0.777 | 51.2 / 0.863 | 30.5 / 0.678 | 44.2 / 0.756 | 30.8 / 0.714 |
| zh m2m100 | 37.0 / 0.728 | 28.5 / 0.766 | 22.9 / 0.652 | 36.6 / 0.704 | 28.2 / 0.681 |

Some of these groups hold only a few lines; read them as hints.

### Cost on this machine (CPU)

| Model | Load (s) | 10 lines (s) | Peak RAM (MB) |
|---|---|---|---|
| MarianMT, 6 beams (ja / ko / zh) | - | 3.29 / 2.40 / 2.94 | 1280 (all three) |
| fugumt | 19.2 | 4.07 | 1525 |
| elan-bt | 13.5 | 1.43 | 1209 |
| opus-big | 16.3 | 4.57 | 1872 |
| m2m100-418m (ja / ko / zh) | 13.6 | 7.47 / 7.09 / 8.02 | 2956 |

The candidate runs shared the machine with other programs, so their times are indicative only.
The MarianMT beam timings came from a quiet run.

## MarianMT beam width

| Beams | chrF++ ja / ko / zh | COMET ja / ko / zh | Seconds per 10 lines ja / ko / zh | Lines changed against 6 |
|---|---|---|---|---|
| 6 (before) | 31.9 / 41.9 / 43.2 | 0.685 / 0.764 / 0.783 | 3.29 / 2.40 / 2.94 | - |
| **4 (now)** | **32.1 / 42.0 / 45.3** | **0.679 / 0.766 / 0.788** | **1.80 / 1.81 / 2.26** | 9/53, 2/50, 4/50 |
| 2 | 32.2 / 38.7 / 45.2 | 0.678 / 0.743 / 0.796 | 1.33 / 1.45 / 1.37 | 19/53, 15/50, 14/50 |
| 1 | 26.6 / 39.2 / 37.7 | 0.652 / 0.743 / 0.764 | 0.73 / 0.67 / 0.83 | 36/53, 23/50, 23/50 |

4 beams is level with 6 on both metrics and takes 23-45% less time; 2 loses on Korean; 1 is clearly worse.
Timings: 6 torch threads, translation alone (no OCR in the process), one run.

### On the 26 sample pages (6 -> 4 beams)

20 of 132 regions changed their translation; some read better, some worse. Fallbacks went from 4
to 2, and **both regions that stopped falling back now show wrong English** where the original
text was shown before: a noisy "company president's secretary" label became "Mr. President.", and
a garbled "why!? hey Siri" fragment became "Hashiri.". One Chinese line gained a spurious
"- What?".

## Sentences split across bubbles (5.4): measured, not built

The multi-bubble runs of the reference set, translated bubble by bubble and then joined first
(MarianMT, 4 beams). This assumes the app knew exactly which bubbles belong together:

| Language (runs) | apart | joined | note |
|---|---|---|---|
| ja (13) | 31.6 / 0.692 | 26.3 / 0.675 | worse on both; joined output often drops content |
| ko (4, all written by hand) | 48.7 / 0.789 | 56.0 / 0.863 | better on both |
| zh (4) | 38.8 / 0.693 | 33.8 / 0.743 | chrF++ worse, COMET better |

The app would also have to guess which bubbles belong together. The brief's rule ("join when a
region does not end a sentence") does not work on comics, which mostly leave out end punctuation:
on the sample pages it would join **83 of 95** neighbouring same-panel pairs, and only **15** of
those are continuations according to the reference set's labels (which hold 16 in the samples).
There is also no reliable way to split the English back over the two bubbles.

So no joining stage and no `ACT_CONTEXT_TRANSLATION` switch exist. Worth another look with a
model that takes earlier bubbles as context, or with Korean runs from real pages.

## Glossary (5.5): built

The reader's list of names and terms is sent with each request (`docs/API.md`, *Glossary*;
`backend/glossary.py`). It is empty by default, and an empty list changes nothing.

How to hide a term from the model was chosen by measurement: lines (of 10 per language) in which
every term came through.

| Method | ja | ko | zh |
|---|---|---|---|
| put the English straight into the source | 2 | 3 | 8 |
| `XQ1`-style tokens | 10 | 10 | 10 (some odd phrasing) |
| **letter pairs (`ZX`, `QV`, `KZ`, `VQ`)** | **10** | **10** | **10** (best output) |
| made-up names (`Zed`, `Kira`) | 10 | 9 | 10 |

Checked on the built feature with the real model: all 39 lines (the same 30 plus three
name-only lines per language) came out with their English terms. Through the whole API on a
Japanese sample page, the four regions containing "Siri" in katakana changed and no other
region did: two "Cyril" became "Siri", and two that had been a fallback or wrong now read
"Hey, Siri ..." (one of them drops the "why!?" before it).

Limits:

- The 30 lines are the ones the method was chosen on, with made-up names, not a separate test.
- Only the first four placeholders were measured; the other four are used only when one region
  holds more than four different terms.
- The model still guesses honorifics and articles around a name ("Mr. Seoyeon", "the Minjun").
- One list for everything; there is no per-series list.

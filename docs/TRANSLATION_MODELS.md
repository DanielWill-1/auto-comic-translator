# Translation model comparison (Phase 4.6)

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

## Progress (2026-12-04): comparison mostly run, no new model so far

### Reference set (`tests/data/translation_reference/`)

| Language | Lines | From the samples | Written by hand | Multi-bubble runs | Noise fragments |
|---|---|---|---|---|---|
| ja | 53 | 53 | 0 | 13 | 14 |
| ko | 50 | 4 | 46 | 4 | 5 |
| zh | 50 | 12 | 38 | 4 | 5 |

The samples hold only 4 Korean and 12 Chinese regions, so the rest were written to resemble
comic dialogue. Written lines are clean text with no OCR noise; the report shows sample and
written scores apart. All references were drafted by Claude and **not yet reviewed** by the
owner. More Korean and Chinese screenshots in `datas/` would let written lines be replaced.

### Candidates (checked on Hugging Face, 2026-12-04)

| Candidate | Repository | License | State |
|---|---|---|---|
| marian, beam 4/2/1 | the app's models | Apache-2.0 / CC-BY-4.0 | scored and timed |
| opus-big (zh) | opus-mt-tc-bible-big-zhx-en | Apache-2.0 | scored |
| elan-bt (ja) | Mitsua/elan-mt-bt-ja-en | CC-BY-SA-4.0 | scored |
| m2m100-418m | facebook/m2m100_418M | MIT | scored |
| fugumt (ja) | staka/fugumt-ja-en | CC-BY-SA-4.0 | **to rerun** with `renormalize_logits` (see below) |
| qwen3.5-0.8b | Qwen/Qwen3.5-0.8B | Apache-2.0 | dropped: too slow on CPU |
| opus-big (ko) | opus-mt-tc-big-ko-en | CC-BY-4.0 | dropped: published model is broken |

- **Qwen3.5 0.8B** did not finish even the Japanese lines in over 13 minutes (3 threads, busy
  machine): `transformers` runs its linear-attention layers through a slow reference path on
  CPU. MarianMT needs seconds per page.
- **opus-mt-tc-big-ko-en:** in every published revision the vocabulary holds only 6670 of the
  32000 Korean source pieces, so Korean reaches the model as unknown tokens.
- **FuguMT:** without `renormalize_logits` its 12-beam search emits garbage (greedy search is
  fine). The setting is now applied; the run that would use it was stopped (low memory).

The downloads of the two dropped models were deleted on 2026-12-04.

Left out: `opus-mt-tc-big-ja-en` and `-zh-en` do not exist. **Over the 2 GB download limit:**
Hy-MT2 1.8B (4.1 GB), Hy-MT3 1.8B (3.6 GB), Qwen3.5 2B (4.6 GB), NLLB-200 600M (2.5 GB, also
non-commercial), M2M100 1.2B (5 GB), MADLAD-400 3B (11.8 GB), TranslateGemma 4B (8.6 GB, Gemma
license) and the larger Hy-MT, Qwen and Gemma models. LFM2-350M-ENJP-MT has a custom license.
No openly licensed manga-specific model in `transformers` format was found (the Sugoi uploads
seen are CTranslate2 conversions). A 4-bit (GGUF) build of an Apache-licensed 1.8B Hy-MT model
would likely fit the limit but needs a new runtime dependency: not tried; the owner decides.

### Results so far (2026-12-04, provisional: references not reviewed)

chrF++ / COMET (`wmt22-comet-da`); higher is better.

| Model | ja | ko | zh | Download |
|---|---|---|---|---|
| **MarianMT, 6 beams (current)** | **31.9 / 0.685** | **41.9 / 0.764** | **43.2 / 0.783** | about 0.9 GB, three models |
| opus-big | - | - | 35.6 / 0.770 | 0.95 GB for zh |
| m2m100-418m | 23.1 / 0.628 | 27.6 / 0.708 | 34.9 / 0.716 | 1.9 GB, one model |
| elan-bt | 21.1 / 0.596 | - | - | 0.12 GB for ja |

**No challenger scored so far beats MarianMT in any language**, on either metric, so none
reaches the blind review. FuguMT (ja) is still open.

### MarianMT beam width

| Beams | chrF++ ja / ko / zh | COMET ja / ko / zh | Seconds per 10 lines ja / ko / zh | Lines changed against 6 |
|---|---|---|---|---|
| 6 (current) | 31.9 / 41.9 / 43.2 | 0.685 / 0.764 / 0.783 | 3.29 / 2.40 / 2.94 | - |
| 4 | 32.1 / 42.0 / 45.3 | 0.679 / 0.766 / 0.788 | 1.80 / 1.81 / 2.26 | 9/53, 2/50, 4/50 |
| 2 | 32.2 / 38.7 / 45.2 | 0.678 / 0.743 / 0.796 | 1.33 / 1.45 / 1.37 | 19/53, 15/50, 14/50 |
| 1 | 26.6 / 39.2 / 37.7 | 0.652 / 0.743 / 0.764 | 0.73 / 0.67 / 0.83 | 36/53, 23/50, 23/50 |

4 beams is level with 6 on both metrics and faster; 2 loses on ko; 1 is clearly worse.
Timings: 6 torch threads, translation alone (no OCR in the process), game closed, one run.
Not adopted yet: the owner decides. The timings of the other candidates are from a busy
machine and are not used.

Joining a multi-bubble run before translating it, with MarianMT (chrF++, apart -> joined):
ja 31.7 -> 26.2, ko 48.7 -> 56.0, zh 41.3 -> 30.7. Only 13/4/4 runs, so this is a hint that
plain joining is not safe for this model, not a result. Context work (5.4) waits for the model
decision.

### How to run

```
python scripts/compare_translators.py list
python scripts/compare_translators.py download fugumt elan-bt      # explicit, network
python scripts/compare_translators.py translate marian fugumt elan-bt
%USERPROFILE%/.cache/act-eval-venv/Scripts/python.exe scripts/compare_translators.py score
python scripts/compare_translators.py blind --challenger ja=<model>
python scripts/compare_translators.py blind-score
```

Models are stored in `~/.cache/act-eval-models` (set `ACT_EVAL_MODELS` to move it), outside
the repository and OneDrive. The scoring environment is described in `requirements-eval.txt`;
it is separate because COMET needs numpy 1.x and transformers 4.x.

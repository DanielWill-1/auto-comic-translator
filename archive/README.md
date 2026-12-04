# Archive

Old and unused files, kept for reference. **Nothing in the application, the extension, or
the test suites reads anything in this folder**, and it is left out of release downloads
(`.gitattributes`, `export-ignore`). Nothing here is maintained; scripts may no longer run,
because they expect their old location.

Archived 2026-12-04, before Phase 5.

| Folder | What it is | Why it is here | Use instead |
|---|---|---|---|
| `experiments/seq2seq/` | Early sequence-to-sequence experiment and its French-English sentence file (attribution in `_about.txt`) | Never part of the application | `backend/translate.py` |
| `experiments/translation/` | Google Translate and NLLB trials. Their extra packages are in `experiments/requirements.txt` | Online or non-adopted translation; the application is local only | `docs/TRANSLATION_MODELS.md` |
| `docs/` | The first product and design documents | Written before most of the application existed | `README.md`, `docs/ROADMAP.md`, `docs/API.md` |
| `tests/test_phase1.py`, `tests/test_phase2.py` | Hand-run pipeline checks from Phases 1 and 2 | Not collected by pytest | `tests/integration/test_real_pipeline.py` |
| `tests/api_test.py` | Hand-run HTTP check against a running server | Same | `tests/integration/test_live_http.py` |
| `translation-reference/` | Source lines and draft English references for the Phase 4.6 model comparison. Not reviewed by a person | The comparison is closed and its tool was deleted | `docs/TRANSLATION_MODELS.md` |
| `design/` | Popup design pictures, dark and light | The popup is built; these were its target | `extension/popup/` |

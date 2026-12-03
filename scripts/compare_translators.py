"""Compare local translation models on the reference set (Phase 4.6).

An evaluation tool, not part of the pipeline. Models are downloaded only by ``download``;
every other step runs offline on what is already on disk.

    python scripts/compare_translators.py list
    python scripts/compare_translators.py download hymt3-1.8b
    python scripts/compare_translators.py translate marian hymt3-1.8b
    <eval venv> scripts/compare_translators.py score          # chrF++ and COMET
    python scripts/compare_translators.py report
    python scripts/compare_translators.py blind --challenger ja=hymt3-1.8b
    python scripts/compare_translators.py blind-score

``translate`` runs in the backend's environment (same torch and transformers, so the costs
are the ones a user would pay). ``score`` needs requirements-eval.txt in its own
environment. Results go to data/eval/translators/. Method and decision: docs/TRANSLATION_MODELS.md.
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import statistics
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

REFERENCE_DIR = PROJECT_ROOT / "tests" / "data" / "translation_reference"
RESULTS_DIR = PROJECT_ROOT / "data" / "eval" / "translators"
# Outside the repository on purpose: several gigabytes that nothing should sync or commit.
MODELS_DIR = Path(os.environ.get("ACT_EVAL_MODELS") or Path.home() / ".cache" / "act-eval-models")

LANGUAGES = ("ja", "ko", "zh")
TAGS = ("dialogue", "short", "sfx", "name", "fragment")
PAGE_LINES = 10
# Not part of the reference set: printed on every run to show that a model loaded properly.
SMOKE_SENTENCES = {"ja": "今日はいい天気ですね。", "ko": "오늘은 날씨가 좋네요.", "zh": "今天天气很好。"}
BATCH_SIZE = 8
BASELINE = "marian"
PERMISSIVE = {"apache-2.0", "mit", "cc-by-4.0"}
SHARE_ALIKE = {"cc-by-sa-4.0"}
COMET_MODEL = "Unbabel/wmt22-comet-da"

# The decision rule, as written in docs/TRANSLATION_MODELS.md before the first run.
MIN_CHRF_GAIN = 3.0
MIN_COMET_GAIN = 0.02
MAX_TIME_RATIO = 1.5
MIN_BLIND_SHARE = 0.6
# What a user may have to download for translation, all three languages together
# (the owner's limit, 2026-12-04; today's three models are about 900 MB).
MAX_DOWNLOAD_MB = 2000


@dataclass(frozen=True)
class Candidate:
    group: str
    kind: str  # "marian", "m2m", "chat"
    repos: dict[str, str]  # language -> Hugging Face repository ("" = the app's local model)
    licenses: dict[str, str]
    options: dict[str, Any] = field(default_factory=dict)


def _all(value: str) -> dict[str, str]:
    return {language: value for language in LANGUAGES}


_APP_LICENSES = {"ja": "apache-2.0", "ko": "apache-2.0", "zh": "cc-by-4.0"}


def _app_marian(group: str, **options: Any) -> Candidate:
    return Candidate(group, "marian", _all(""), _APP_LICENSES, options)


CANDIDATES: dict[str, Candidate] = {
    BASELINE: _app_marian("baseline"),
    "marian-beam4": _app_marian("beam width", num_beams=4),
    "marian-beam2": _app_marian("beam width", num_beams=2),
    "marian-beam1": _app_marian("beam width", num_beams=1),
    # opus-mt-tc-big-ko-en is not listed: as published (every revision) its vocabulary holds only
    # 6670 of the 32000 Korean source pieces, so Korean text reaches the model as <unk>.
    "opus-big": Candidate(
        "bigger OPUS-MT", "marian", {"zh": "Helsinki-NLP/opus-mt-tc-bible-big-zhx-en"}, {"zh": "apache-2.0"}
    ),
    # Without renormalize_logits its beam search emits garbage (greedy search is fine).
    "fugumt": Candidate(
        "ja specialist", "marian", {"ja": "staka/fugumt-ja-en"}, {"ja": "cc-by-sa-4.0"}, {"renormalize_logits": True}
    ),
    "elan-bt": Candidate("ja specialist", "marian", {"ja": "Mitsua/elan-mt-bt-ja-en"}, {"ja": "cc-by-sa-4.0"}),
    "m2m100-418m": Candidate(
        "multilingual", "m2m", _all("facebook/m2m100_418M"), _all("mit"), {"num_beams": 4}
    ),
    "qwen3.5-0.8b": Candidate("small LLM", "chat", _all("Qwen/Qwen3.5-0.8B"), _all("apache-2.0")),
}


# --------------------------------------------------------------------------- reference set


def load_reference(directory: Path = REFERENCE_DIR) -> dict[str, dict[str, Any]]:
    return {
        language: json.loads((directory / f"{language}.json").read_text(encoding="utf-8"))
        for language in LANGUAGES
        if (directory / f"{language}.json").is_file()
    }


def sequence_sources(data: dict[str, Any]) -> list[dict[str, str]]:
    """Each multi-bubble run joined into one source line, in reading order."""
    separator = " "
    joined = []
    for sequence in data.get("sequences", []):
        parts = [line["source"] for line in data["lines"] if line["sequence"] == sequence["id"]]
        joined.append({"id": sequence["id"], "source": separator.join(parts), "reference": sequence["reference"]})
    return joined


# --------------------------------------------------------------------------- shared rules


_CJK = re.compile(r"[぀-ヿ㐀-鿿가-힯ㄱ-ㆎ]")


def judge_output(source: str, output: str) -> tuple[str, str]:
    """What a reader would get for this output, and why: the app's guard applies to all models."""
    from backend.translate import looks_degenerate

    text = " ".join(output.split())
    if not text:
        return source, "empty"
    if looks_degenerate(source, text):
        return source, "babble"
    letters = [c for c in text if not c.isspace()]
    if text == " ".join(source.split()) or len(_CJK.findall(text)) > 0.3 * len(letters):
        return text, "untranslated"
    return text, "ok"


def pages_of(lines: list[Any], size: int = PAGE_LINES) -> list[list[Any]]:
    return [lines[i : i + size] for i in range(0, len(lines), size)]


# --------------------------------------------------------------------------- model adapters


def model_directory(repo: str, models_dir: Path = MODELS_DIR) -> Path:
    return models_dir / repo.replace("/", "__")


def download(name: str, models_dir: Path = MODELS_DIR) -> None:
    from huggingface_hub import HfApi, snapshot_download

    for repo in sorted(set(CANDIDATES[name].repos.values()) - {""}):
        # token=False: nothing that identifies the user goes with the request.
        files = HfApi(token=False).list_repo_files(repo, token=False)
        ignore = ["*.h5", "*.msgpack", "*.ot", "*.onnx", "rust_model*", "*.gguf"]
        if any(f.endswith(".safetensors") for f in files):
            ignore.append("*.bin")
        print(f"downloading {repo} ...", flush=True)
        snapshot_download(
            repo, local_dir=str(model_directory(repo, models_dir)), ignore_patterns=ignore, token=False, max_workers=1
        )


def _limit(config: Any, longest: int) -> int:
    return min(config.max_length, int(config.max_new_tokens_factor * longest) + config.max_new_tokens_allowance)


def _batched_by_length(
    texts: list[str], length: Callable[[str], int], run: Callable[[list[str], int], list[str]]
) -> list[str]:
    """The app's batching: similar lengths together, output capped per batch."""
    lengths = [length(text) for text in texts]
    order = sorted(range(len(texts)), key=lambda index: lengths[index])
    outputs = [""] * len(texts)
    for start in range(0, len(order), BATCH_SIZE):
        indices = order[start : start + BATCH_SIZE]
        decoded = run([texts[i] for i in indices], max(lengths[i] for i in indices))
        for index, text in zip(indices, decoded):
            outputs[index] = text
    return outputs


def directory_size_mb(path: Path) -> int:
    """What was downloaded: every file, without the downloader's own bookkeeping."""
    files = (f for f in path.rglob("*") if f.is_file() and ".cache" not in f.relative_to(path).parts)
    return round(sum(f.stat().st_size for f in files) / 1e6)


def build_translator(
    candidate: Candidate, language: str, models_dir: Path
) -> tuple[Callable[[list[str]], list[str]], dict[str, Any]]:
    """Load one model; returns a function translating a list of lines and facts about it."""
    import torch
    from transformers import AutoModelForCausalLM, AutoModelForSeq2SeqLM, AutoTokenizer, MarianMTModel, MarianTokenizer

    from backend.config import LOCAL_MODELS, TranslationConfig

    config = TranslationConfig()
    repo = candidate.repos[language]
    path = Path(LOCAL_MODELS[f"{language}-en"]) if not repo else model_directory(repo, models_dir)
    if not path.is_dir():
        raise FileNotFoundError(f"{path} is missing; run the download step first")
    local = {"local_files_only": True}
    facts: dict[str, Any] = {"repo": repo or f"Helsinki-NLP/opus-mt-{language}-en", "disk_mb": directory_size_mb(path)}

    if candidate.kind == "chat":
        tokenizer = AutoTokenizer.from_pretrained(str(path), **local)
        tokenizer.padding_side = "left"
        if tokenizer.pad_token_id is None:
            tokenizer.pad_token = tokenizer.eos_token
        model = AutoModelForCausalLM.from_pretrained(str(path), dtype="auto", **local).eval()
        facts["dtype"] = str(model.dtype)

        def run(batch: list[str], longest: int) -> list[str]:
            prompts = [
                tokenizer.apply_chat_template(
                    [{"role": "user", "content": chat_prompt(language, text)}],
                    tokenize=False,
                    add_generation_prompt=True,
                    enable_thinking=False,
                )
                for text in batch
            ]
            inputs = tokenizer(prompts, return_tensors="pt", padding=True, add_special_tokens=False)
            inputs.pop("token_type_ids", None)
            with torch.inference_mode():
                output = model.generate(
                    **inputs,
                    do_sample=False,
                    num_beams=1,
                    max_new_tokens=_limit(config, longest),
                    pad_token_id=tokenizer.pad_token_id,
                )
            return tokenizer.batch_decode(output[:, inputs["input_ids"].shape[1] :], skip_special_tokens=True)

    else:
        if candidate.kind == "marian":
            tokenizer = MarianTokenizer.from_pretrained(str(path), **local)
            model = MarianMTModel.from_pretrained(str(path), dtype=torch.float32, **local).eval()
        else:
            tokenizer = AutoTokenizer.from_pretrained(str(path), src_lang=language, **local)
            model = AutoModelForSeq2SeqLM.from_pretrained(str(path), dtype=torch.float32, **local).eval()
        extra = dict(candidate.options)
        if candidate.kind == "m2m":
            extra["forced_bos_token_id"] = tokenizer.get_lang_id("en")
        facts["num_beams"] = extra.get("num_beams", model.generation_config.num_beams)

        def run(batch: list[str], longest: int) -> list[str]:
            inputs = tokenizer(batch, return_tensors="pt", padding=True, truncation=True)
            with torch.inference_mode():
                output = model.generate(**inputs, max_new_tokens=_limit(config, longest), **extra)
            return tokenizer.batch_decode(output, skip_special_tokens=True)

    def length(text: str) -> int:
        return len(tokenizer(text, truncation=True)["input_ids"])

    return lambda texts: _batched_by_length(texts, length, run), facts


def chat_prompt(language: str, text: str) -> str:
    name = {"ja": "Japanese", "ko": "Korean", "zh": "Chinese"}[language]
    return (
        f"Translate this line from a {name} comic into natural English. "
        f"Reply with the translation only.\n\n{text}"
    )


# --------------------------------------------------------------------------- translate


def lower_priority() -> None:
    """Give way to whatever else the machine is doing; child processes inherit this."""
    if os.name == "nt":
        import ctypes

        kernel = ctypes.windll.kernel32
        kernel.GetCurrentProcess.restype = ctypes.c_void_p
        kernel.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
        kernel.SetPriorityClass(kernel.GetCurrentProcess(), 0x4000)  # below normal
    else:
        os.nice(10)


def translate_candidate(
    name: str,
    models_dir: Path,
    results_dir: Path,
    threads: int,
    reference: dict[str, dict[str, Any]],
    busy: bool = False,
) -> dict[str, Any]:
    import torch

    from scripts.benchmark import _peak_memory_mb

    torch.set_num_threads(threads)
    candidate = CANDIDATES[name]
    result: dict[str, Any] = {
        "candidate": name,
        "group": candidate.group,
        "threads": threads,
        "busy_machine": busy,
        "torch": torch.__version__,
        "run_at": time.strftime("%Y-%m-%d %H:%M"),
        "languages": {},
    }
    loaded: dict[str, tuple[Any, dict[str, Any], float]] = {}
    for language, data in reference.items():
        if language not in candidate.repos:
            continue
        repo = candidate.repos[language]
        # A multilingual model is one load shared by its languages (only the tokenizer
        # differs); loading it again per language is kept for simplicity and timed apart.
        started = time.perf_counter()
        loaded.clear()
        translate, facts = build_translator(candidate, language, models_dir)
        load_seconds = time.perf_counter() - started
        # Warm-up, not timed; a plain sentence, so a broken model is visible at once.
        smoke = translate([SMOKE_SENTENCES[language]])[0]
        print(f"{name} {language} smoke: {smoke!r}", flush=True)

        lines, page_seconds = [], []
        for page in pages_of(data["lines"]):
            started = time.perf_counter()
            outputs = translate([line["source"] for line in page])
            page_seconds.append((time.perf_counter() - started) * PAGE_LINES / len(page))
            for line, output in zip(page, outputs):
                text, verdict = judge_output(line["source"], output)
                lines.append({"id": line["id"], "output": output, "text": text, "verdict": verdict})

        noise = [
            {"source": source, "output": output, "verdict": judge_output(source, output)[1]}
            for source, output in zip(data.get("noise", []), translate(data.get("noise", [])))
        ]
        sequences = sequence_sources(data)
        joined = [
            {"id": item["id"], "text": judge_output(item["source"], output)[0]}
            for item, output in zip(sequences, translate([item["source"] for item in sequences]))
        ]
        result["languages"][language] = {
            **facts,
            "smoke": smoke,
            "license": candidate.licenses[language],
            "load_seconds": round(load_seconds, 2),
            "page_seconds_median": round(statistics.median(page_seconds), 2),
            "page_seconds_max": round(max(page_seconds), 2),
            "lines": lines,
            "noise": noise,
            "sequences": joined,
        }
        print(
            f"{name} {language}: load {load_seconds:.1f}s, page of {PAGE_LINES} "
            f"median {statistics.median(page_seconds):.2f}s",
            flush=True,
        )
        del translate
    result["peak_memory_mb"] = _peak_memory_mb()
    results_dir.mkdir(parents=True, exist_ok=True)
    (results_dir / f"{name}.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    return result


def load_results(results_dir: Path = RESULTS_DIR) -> dict[str, dict[str, Any]]:
    found = {}
    for name in CANDIDATES:
        path = results_dir / f"{name}.json"
        if path.is_file():
            found[name] = json.loads(path.read_text(encoding="utf-8"))
    return found


# --------------------------------------------------------------------------- score


def mean(values: list[float]) -> float:
    return sum(values) / len(values) if values else 0.0


def bootstrap_interval(
    count: int, difference: Callable[[list[int]], float], samples: int = 1000, seed: int = 46
) -> tuple[float, float]:
    """95% interval of a paired difference, resampling lines with replacement."""
    rng = random.Random(seed)
    values = sorted(difference([rng.randrange(count) for _ in range(count)]) for _ in range(samples))
    return values[int(0.025 * samples)], values[int(0.975 * samples) - 1]


def subsets(lines: list[dict[str, Any]]) -> dict[str, list[int]]:
    """Line positions per reporting slice: everything, real vs written, and each tag."""
    out = {"all": list(range(len(lines)))}
    for key, field_name, value in (
        [("sample", "origin", "sample"), ("written", "origin", "written")]
        + [(tag, "tag", tag) for tag in TAGS]
    ):
        indices = [i for i, line in enumerate(lines) if line[field_name] == value]
        if indices:
            out[key] = indices
    return out


def score(results_dir: Path, reference: dict[str, dict[str, Any]], use_comet: bool) -> dict[str, Any]:
    from sacrebleu.metrics import CHRF

    chrf = CHRF(word_order=2)  # chrF++
    comet = None
    if use_comet:
        from comet import download_model, load_from_checkpoint

        comet = load_from_checkpoint(download_model(COMET_MODEL))

    def chrf_of(hypotheses: list[str], references: list[str], indices: list[int]) -> float:
        return chrf.corpus_score([hypotheses[i] for i in indices], [[references[i] for i in indices]]).score

    def comet_of(sources: list[str], hypotheses: list[str], references: list[str]) -> list[float]:
        data = [{"src": s, "mt": h, "ref": r} for s, h, r in zip(sources, hypotheses, references)]
        return list(comet.predict(data, batch_size=8, gpus=0, num_workers=1, progress_bar=False).scores)

    results = load_results(results_dir)
    scores: dict[str, Any] = {}
    cache: dict[tuple[str, str], tuple[list[str], list[float]]] = {}
    for name, result in results.items():
        for language, entry in result["languages"].items():
            data = reference[language]
            lines = data["lines"]
            by_id = {item["id"]: item["text"] for item in entry["lines"]}
            if any(line["id"] not in by_id for line in lines):
                print(f"skipped {name} {language}: translated before the reference set changed")
                continue
            sources = [line["source"] for line in lines]
            references = [line["reference"] for line in lines]
            hypotheses = [by_id[line["id"]] for line in lines]
            per_line = comet_of(sources, hypotheses, references) if comet else []
            cache[(name, language)] = (hypotheses, per_line)
            row: dict[str, Any] = {
                key: {
                    "lines": len(indices),
                    "chrf": round(chrf_of(hypotheses, references, indices), 1),
                    "comet": round(mean([per_line[i] for i in indices]), 3) if per_line else None,
                }
                for key, indices in subsets(lines).items()
            }
            joined = sequence_sources(data)
            joined_by_id = {item["id"]: item["text"] for item in entry["sequences"]}
            if joined:
                texts = [joined_by_id[item["id"]] for item in joined]
                wanted = [item["reference"] for item in joined]
                row["sequences_joined"] = {
                    "lines": len(joined),
                    "chrf": round(chrf_of(texts, wanted, list(range(len(joined)))), 1),
                    "comet": round(mean(comet_of([i["source"] for i in joined], texts, wanted)), 3) if comet else None,
                }
                # The same runs translated bubble by bubble, then put side by side.
                apart = [
                    " ".join(by_id[line["id"]] for line in lines if line["sequence"] == item["id"]) for item in joined
                ]
                row["sequences_apart"] = {
                    "lines": len(joined),
                    "chrf": round(chrf_of(apart, wanted, list(range(len(joined)))), 1),
                    "comet": round(mean(comet_of([i["source"] for i in joined], apart, wanted)), 3) if comet else None,
                }
            scores.setdefault(name, {})[language] = row

    for name, languages in scores.items():
        for language, row in languages.items():
            if name == BASELINE or (BASELINE, language) not in cache:
                continue
            references = [line["reference"] for line in reference[language]["lines"]]
            ours, ours_comet = cache[(name, language)]
            base, base_comet = cache[(BASELINE, language)]
            low, high = bootstrap_interval(
                len(references),
                lambda ix: chrf_of(ours, references, ix) - chrf_of(base, references, ix),
                samples=300,
            )
            row["versus_baseline"] = {"chrf_interval": [round(low, 1), round(high, 1)]}
            if ours_comet:
                low, high = bootstrap_interval(
                    len(references), lambda ix: mean([ours_comet[i] - base_comet[i] for i in ix])
                )
                row["versus_baseline"]["comet_interval"] = [round(low, 3), round(high, 3)]
    (results_dir / "scores.json").write_text(json.dumps(scores, indent=1), encoding="utf-8")
    return scores


# --------------------------------------------------------------------------- report


def verdict_for(
    name: str, language: str, results: dict[str, Any], scores: dict[str, Any]
) -> tuple[bool, list[str]]:
    """Whether a candidate clears the automatic part of the decision rule, and what stops it."""
    row = scores[name][language]
    base = scores[BASELINE][language]
    entry = results[name]["languages"][language]
    baseline_entry = results[BASELINE]["languages"][language]
    reasons = []
    gain = row["all"]["chrf"] - base["all"]["chrf"]
    interval = row.get("versus_baseline", {})
    if gain < MIN_CHRF_GAIN or interval.get("chrf_interval", [0])[0] <= 0:
        reasons.append(f"chrF++ {gain:+.1f}")
    if row["all"]["comet"] is None or base["all"]["comet"] is None:
        reasons.append("COMET not measured")
    else:
        gain = row["all"]["comet"] - base["all"]["comet"]
        if gain < MIN_COMET_GAIN - 1e-9 or interval.get("comet_interval", [0])[0] <= 0:
            reasons.append(f"COMET {gain:+.3f}")
    download_mb = entry["disk_mb"]
    if CANDIDATES[name].kind == "marian":
        # One model per language: the other languages still need theirs.
        download_mb += sum(
            other["disk_mb"] for key, other in results[BASELINE]["languages"].items() if key != language
        )
    if download_mb > MAX_DOWNLOAD_MB:
        reasons.append(f"{download_mb / 1000:.1f} GB download")
    ratio = entry["page_seconds_median"] / max(baseline_entry["page_seconds_median"], 1e-9)
    if results[name].get("busy_machine") or results[BASELINE].get("busy_machine"):
        reasons.append("time not measured on an idle machine")
    elif ratio > MAX_TIME_RATIO:
        reasons.append(f"{ratio:.1f}x the time")
    license_name = entry["license"]
    if license_name in SHARE_ALIKE:
        reasons.append(f"{license_name}: owner decides")
    elif license_name not in PERMISSIVE:
        reasons.append(f"{license_name}: reference only")
    return not reasons, reasons


def report(results_dir: Path) -> str:
    results = load_results(results_dir)
    path = results_dir / "scores.json"
    scores = json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}
    out: list[str] = []
    for language in LANGUAGES:
        names = [n for n in results if language in results[n]["languages"]]
        if not names:
            continue
        out += [
            f"\n### {language}\n",
            "| Model | License | chrF++ | COMET | chrF++ sample / written | Page of 10 (s) | Peak RAM (MB) "
            "| Disk (MB) | Noise: babble / empty / untranslated | Automatic bar |",
            "|---|---|---|---|---|---|---|---|---|---|",
        ]
        for name in names:
            entry = results[name]["languages"][language]
            row = scores.get(name, {}).get(language, {})
            whole = row.get("all", {})
            verdicts = [item["verdict"] for item in entry["noise"]]
            bar = "baseline"
            if name != BASELINE:
                bar = "not scored"
                if row and language in scores.get(BASELINE, {}):
                    passed, reasons = verdict_for(name, language, results, scores)
                    bar = "passes" if passed else "; ".join(reasons)
            split = " / ".join(str(row.get(key, {}).get("chrf", "-")) for key in ("sample", "written"))
            out.append(
                f"| {name} | {entry['license']} | {whole.get('chrf', '-')} | {whole.get('comet', '-')} | {split} "
                f"| {entry['page_seconds_median']} | {results[name]['peak_memory_mb']} | {entry['disk_mb']} "
                f"| {verdicts.count('babble')} / {verdicts.count('empty')} / {verdicts.count('untranslated')} "
                f"of {len(verdicts)} | {bar} |"
            )
        out += ["", "chrF++ / COMET by tag and for multi-bubble runs:", ""]
        keys = [k for k in (*TAGS, "sequences_apart", "sequences_joined") if any(
            k in scores.get(n, {}).get(language, {}) for n in names)]
        if keys:
            out.append("| Model | " + " | ".join(keys) + " |")
            out.append("|---" * (len(keys) + 1) + "|")
            for name in names:
                row = scores.get(name, {}).get(language, {})
                cells = [f"{row[k]['chrf']} / {row[k]['comet']}" if k in row else "-" for k in keys]
                out.append(f"| {name} | " + " | ".join(cells) + " |")
    return "\n".join(out)


# --------------------------------------------------------------------------- blind review


def build_blind_sheet(
    challengers: dict[str, str],
    results: dict[str, Any],
    reference: dict[str, dict[str, Any]],
    total: int = 40,
    seed: int = 46,
) -> tuple[str, list[dict[str, str]]]:
    """A side-by-side sheet with model names hidden, and the key that reveals them."""
    rng = random.Random(seed)
    per_language = total // max(1, len(challengers))
    chosen = []
    for language, challenger in sorted(challengers.items()):
        a = {i["id"]: i["text"] for i in results[BASELINE]["languages"][language]["lines"]}
        b = {i["id"]: i["text"] for i in results[challenger]["languages"][language]["lines"]}
        differing = [line for line in reference[language]["lines"] if a[line["id"]] != b[line["id"]]]
        for line in rng.sample(differing, min(per_language, len(differing))):
            chosen.append((language, challenger, line, a[line["id"]], b[line["id"]]))
    rng.shuffle(chosen)
    sheet = [
        "# Blind translation review",
        "",
        "For each line write `A`, `B` or `=` after **Pick:**. Which model is which is hidden",
        "and changes from line to line. \"Meaning\" is a draft reference and may itself be wrong.",
        "",
    ]
    key = []
    for number, (language, challenger, line, base_text, other_text) in enumerate(chosen, 1):
        pair = [(BASELINE, base_text), (challenger, other_text)]
        rng.shuffle(pair)
        sheet += [
            f"## {number} ({language})",
            "",
            f"- Source: {line['source']}",
            f"- Meaning: {line['reference']}",
            f"- A: {pair[0][1]}",
            f"- B: {pair[1][1]}",
            "",
            "**Pick:**",
            "",
        ]
        key.append({"number": str(number), "language": language, "id": line["id"], "A": pair[0][0], "B": pair[1][0]})
    return "\n".join(sheet), key


def score_blind_sheet(sheet: str, key: list[dict[str, str]]) -> dict[str, dict[str, int]]:
    """Wins per model and language, ties and unanswered lines counted apart."""
    picks: dict[str, str] = {}
    for block in re.split(r"(?m)^## ", sheet)[1:]:
        number = block.split(maxsplit=1)[0]
        match = re.search(r"(?m)^\*\*Pick:\*\*[ \t]*([ABab=])[ \t]*$", block)
        picks[number] = match.group(1).upper() if match else ""
    tally: dict[str, dict[str, int]] = {}
    for item in key:
        row = tally.setdefault(item["language"], {})
        pick = picks.get(item["number"], "")
        label = item[pick] if pick in ("A", "B") else "tie" if pick == "=" else "unanswered"
        row[label] = row.get(label, 0) + 1
    return tally


# --------------------------------------------------------------------------- command line


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("command", choices=["list", "download", "translate", "score", "report", "blind", "blind-score"])
    parser.add_argument("candidates", nargs="*")
    parser.add_argument("--models-dir", type=Path, default=MODELS_DIR)
    parser.add_argument("--results-dir", type=Path, default=RESULTS_DIR)
    parser.add_argument("--threads", type=int, default=6, help="torch threads while translating")
    parser.add_argument("--no-comet", action="store_true")
    parser.add_argument("--busy", action="store_true", help="machine in use: run at low priority, distrust timings")
    parser.add_argument("--challenger", action="append", default=[], metavar="LANG=MODEL")
    args = parser.parse_args(argv)

    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    if args.busy:
        lower_priority()
    unknown = [name for name in args.candidates if name not in CANDIDATES]
    if unknown:
        parser.error(f"unknown candidates: {', '.join(unknown)}")

    if args.command == "list":
        for name, candidate in CANDIDATES.items():
            repos = ", ".join(f"{k}: {v or 'app model'} ({candidate.licenses[k]})" for k, v in candidate.repos.items())
            print(f"{name:14} [{candidate.group}] {repos}")
    elif args.command == "download":
        for name in args.candidates:
            download(name, args.models_dir)
    elif args.command == "translate":
        if len(args.candidates) == 1:
            translate_candidate(
                args.candidates[0], args.models_dir, args.results_dir, args.threads, load_reference(), args.busy
            )
        else:
            # One process per model, so peak memory and load time belong to that model.
            failed = []
            for name in args.candidates:
                code = subprocess.call(
                    [sys.executable, str(Path(__file__).resolve()), "translate", name,
                     "--models-dir", str(args.models_dir), "--results-dir", str(args.results_dir),
                     "--threads", str(args.threads), *(["--busy"] if args.busy else [])]
                )
                if code:
                    failed.append(name)
            if failed:
                print(f"failed: {', '.join(failed)}")
                return 1
    elif args.command == "score":
        score(args.results_dir, load_reference(), not args.no_comet)
        print(report(args.results_dir))
    elif args.command == "report":
        print(report(args.results_dir))
    elif args.command == "blind":
        challengers = dict(item.split("=", 1) for item in args.challenger)
        if not challengers:
            parser.error("name at least one --challenger LANG=MODEL")
        sheet, key = build_blind_sheet(challengers, load_results(args.results_dir), load_reference())
        (args.results_dir / "blind_sheet.md").write_text(sheet, encoding="utf-8")
        (args.results_dir / "blind_key.json").write_text(json.dumps(key, indent=1), encoding="utf-8")
        print(f"sheet: {args.results_dir / 'blind_sheet.md'} ({len(key)} lines)")
    else:
        sheet = (args.results_dir / "blind_sheet.md").read_text(encoding="utf-8-sig")
        key = json.loads((args.results_dir / "blind_key.json").read_text(encoding="utf-8"))
        for language, row in score_blind_sheet(sheet, key).items():
            decided = sum(v for k, v in row.items() if k not in ("tie", "unanswered"))
            shares = {k: f"{v}/{decided}" for k, v in row.items() if k not in ("tie", "unanswered")}
            print(f"{language}: {shares or 'nothing decided'}; ties {row.get('tie', 0)}, "
                  f"unanswered {row.get('unanswered', 0)} (a challenger needs {MIN_BLIND_SHARE:.0%})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""The translation comparison tool's own logic (no model is loaded, nothing is downloaded)."""

from __future__ import annotations

import pytest

from scripts.compare_translators import (
    BASELINE,
    CANDIDATES,
    LANGUAGES,
    TAGS,
    _batched_by_length,
    bootstrap_interval,
    build_blind_sheet,
    judge_output,
    load_reference,
    pages_of,
    score_blind_sheet,
    sequence_sources,
    subsets,
    verdict_for,
)

REFERENCE = load_reference()


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_reference_set_is_complete_and_consistent(language):
    data = REFERENCE[language]
    lines = data["lines"]
    assert len(lines) >= 50
    assert len({line["id"] for line in lines}) == len(lines)
    for line in lines:
        assert line["source"].strip() and line["reference"].strip()
        assert line["tag"] in TAGS
        assert line["origin"] in ("sample", "written")
        assert (line["page"] is None) == (line["origin"] == "written")
    declared = {sequence["id"] for sequence in data["sequences"]}
    assert declared == {line["sequence"] for line in lines if line["sequence"]}
    for identifier in declared:
        positions = [i for i, line in enumerate(lines) if line["sequence"] == identifier]
        # A run is at least two bubbles, listed next to each other in reading order.
        assert len(positions) >= 2 and positions == list(range(positions[0], positions[-1] + 1))


def test_a_run_of_bubbles_is_joined_in_reading_order():
    data = {
        "lines": [
            {"source": "一", "sequence": "s"},
            {"source": "x", "sequence": None},
            {"source": "二", "sequence": "s"},
        ],
        "sequences": [{"id": "s", "reference": "one two"}],
    }
    assert sequence_sources(data) == [{"id": "s", "source": "一 二", "reference": "one two"}]


@pytest.mark.parametrize(
    "source, output, verdict",
    [
        ("こんにちは", "Hello.", "ok"),
        ("こんにちは", "   ", "empty"),
        ("No かよ", "No, " * 30, "babble"),
        ("こんにちは", "こんにちは", "untranslated"),
        ("こんにちは", "It means こんにちは世界のみなさま", "untranslated"),
        ("VN", "VN", "untranslated"),
    ],
)
def test_outputs_are_judged_the_way_the_app_would_treat_them(source, output, verdict):
    text, found = judge_output(source, output)
    assert found == verdict
    if verdict in ("empty", "babble"):
        assert text == source  # the reader would keep seeing the original


def test_batching_groups_similar_lengths_and_keeps_order():
    seen = []

    def run(batch, longest):
        seen.append((len(batch), longest))
        return [text.upper() for text in batch]

    texts = ["a" * n for n in (9, 1, 8, 2, 7, 3, 6, 4, 5, 10)]
    assert _batched_by_length(texts, len, run) == [text.upper() for text in texts]
    assert seen == [(8, 8), (2, 10)]


def test_pages_hold_ten_lines():
    assert [len(page) for page in pages_of(list(range(23)))] == [10, 10, 3]


def test_slices_cover_origin_and_tags():
    lines = [{"origin": "sample", "tag": "sfx"}, {"origin": "written", "tag": "short"}]
    assert subsets(lines) == {"all": [0, 1], "sample": [0], "written": [1], "short": [1], "sfx": [0]}


def test_the_bootstrap_interval_is_repeatable_and_brackets_a_constant_gain():
    assert bootstrap_interval(20, lambda indices: 2.0) == (2.0, 2.0)
    values = [i % 3 - 1 for i in range(30)]
    difference = lambda indices: sum(values[i] for i in indices) / len(indices)
    low, high = bootstrap_interval(30, difference)
    assert low < 0 < high and (low, high) == bootstrap_interval(30, difference)


def comparison(
    chrf=45.0, comet=0.75, seconds=3.0, license_name="apache-2.0", interval=(1.0, 0.01),
    disk=1900, name="m2m100-418m", busy=False,
):
    results = {
        BASELINE: {"languages": {key: {"page_seconds_median": 2.5, "license": "apache-2.0", "disk_mb": 300}
                                 for key in LANGUAGES}},
        name: {"busy_machine": busy,
               "languages": {"ja": {"page_seconds_median": seconds, "license": license_name, "disk_mb": disk}}},
    }
    scores = {
        BASELINE: {"ja": {"all": {"chrf": 40.0, "comet": 0.70}}},
        name: {
            "ja": {
                "all": {"chrf": chrf, "comet": comet},
                "versus_baseline": {"chrf_interval": [interval[0], 9], "comet_interval": [interval[1], 0.2]},
            }
        },
    }
    return verdict_for(name, "ja", results, scores)


def test_a_clear_permissive_affordable_winner_passes():
    assert comparison() == (True, [])


@pytest.mark.parametrize(
    "change, reason",
    [
        ({"chrf": 42.0}, "chrF++"),
        ({"interval": (-0.5, 0.01)}, "chrF++"),
        ({"comet": 0.71}, "COMET"),
        ({"comet": None}, "COMET not measured"),
        ({"seconds": 4.0}, "the time"),
        ({"license_name": "cc-by-sa-4.0"}, "owner decides"),
        ({"license_name": "cc-by-nc-4.0"}, "reference only"),
        ({"disk": 2100}, "download"),
        # A model for one language only: the other two languages still need theirs.
        ({"disk": 1500, "name": "opus-big"}, "2.1 GB download"),
        ({"busy": True}, "idle machine"),
    ],
)
def test_each_part_of_the_rule_can_stop_a_candidate(change, reason):
    passed, reasons = comparison(**change)
    assert not passed and any(reason in item for item in reasons)


def test_every_candidate_states_a_license_for_each_language():
    for name, candidate in CANDIDATES.items():
        assert candidate.repos and set(candidate.repos) == set(candidate.licenses), name


def blind_inputs():
    lines = [{"id": f"ja{i}", "source": f"s{i}", "reference": f"r{i}"} for i in range(60)]

    def outputs(prefix):
        # The first ten lines agree, so there is nothing to judge on them.
        return {"languages": {"ja": {"lines": [
            {"id": line["id"], "text": "same" if i < 10 else f"{prefix}{i}"} for i, line in enumerate(lines)
        ]}}}

    return {BASELINE: outputs("base"), "fugumt": outputs("other")}, {"ja": {"lines": lines}}


def test_the_blind_sheet_hides_names_and_only_asks_where_outputs_differ():
    results, reference = blind_inputs()
    sheet, key = build_blind_sheet({"ja": "fugumt"}, results, reference, total=40)
    assert len(key) == 40 and "fugumt" not in sheet and "marian" not in sheet
    assert "same" not in sheet
    assert {item["A"] for item in key} == {BASELINE, "fugumt"}  # sides are shuffled


def test_blind_picks_are_counted_per_model():
    results, reference = blind_inputs()
    sheet, key = build_blind_sheet({"ja": "fugumt"}, results, reference, total=4)
    blocks = sheet.split("\n**Pick:**")  # the introduction mentions it mid-line
    marks = [" A", " =", "", " b"]
    filled = blocks[0] + "".join(f"\n**Pick:**{mark}{block}" for mark, block in zip(marks, blocks[1:]))
    row = score_blind_sheet(filled, key)["ja"]
    assert row["tie"] == 1 and row["unanswered"] == 1
    expected = [key[0]["A"], key[3]["B"]]
    for model in set(expected):
        assert row[model] == expected.count(model)


def test_download_size_ignores_the_downloaders_bookkeeping_but_not_a_cache_parent(tmp_path):
    from scripts.compare_translators import directory_size_mb

    model = tmp_path / ".cache" / "models" / "one"
    (model / ".cache" / "huggingface").mkdir(parents=True)
    (model / "weights.bin").write_bytes(b"x" * 3_000_000)
    (model / ".cache" / "huggingface" / "partial").write_bytes(b"x" * 5_000_000)
    assert directory_size_mb(model) == 3

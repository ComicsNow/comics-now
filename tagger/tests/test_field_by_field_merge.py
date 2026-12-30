"""Unit tests for field-by-field best metadata selection and synthesis."""
import pytest
from tagger_app.core.metadata import (
    score_description_quality,
    merge_best_metadata_fields,
    clean_description,
)
from tagger_app.core.enrichment import consolidate_all_candidates, enrich_metadata_from_other_sources


# ---------------------------------------------------------------------------
# Description Quality Scoring Tests
# ---------------------------------------------------------------------------
def test_score_description_quality_empty_and_foreign():
    assert score_description_quality("") == 0.0
    assert score_description_quality(None) == 0.0
    assert score_description_quality("No description available.") == 0.0
    # Foreign language should score 0.0
    german = "Der junge Perry Potter-Mock wird von einer radioaktiven Molch gebissen und erhält übermenschliche Kräfte."
    assert score_description_quality(german) == 0.0


def test_score_description_quality_richness():
    short_stub = "Issue #1 of the series."
    rich_synopsis = (
        "Following the harrowing events of the previous arc, Nightward finds himself pushed to his mental "
        "and physical limits. As the Prankster unleashes chaos across Mockford City, ancient secrets buried "
        "beneath Fernhill House begin to surface.\n\n"
        "With stunning artwork and gripping dialogue, this milestone issue redefines the Dim Rider's "
        "greatest conflict for a whole new generation."
    )

    score_stub = score_description_quality(short_stub)
    score_rich = score_description_quality(rich_synopsis)

    assert score_stub < 0.5
    assert score_rich > 1.5
    assert score_rich > score_stub


# ---------------------------------------------------------------------------
# Field-by-Field Synthesis Tests
# ---------------------------------------------------------------------------
def test_merge_best_metadata_description_competition():
    """Richer plot description from a secondary source wins over a 1-sentence stub from primary."""
    cand_cv = {
        "title": "Clockkeepers #1",
        "series": "Clockkeepers",
        "number": "1",
        "publisher": "DC Comics",
        "description": "Who minds the Clockkeepers? First issue.",
        "writer": "Aldo Marsh",
        "penciller": "Dov Gibson",
        "source_url": "https://comicvine.gamespot.com/clockkeepers-1"
    }
    cand_gr = {
        "title": "Clockkeepers (1986) #1",
        "series": "Clockkeepers",
        "number": "1",
        "publisher": "DC Comics",
        "description": (
            "This Hugo Award-winning graphic novel chronicles the fall from grace of a group of super-heroes "
            "plagued by all-too-human failings. Along the way, the concept of the superhero is dissected as "
            "an assassin begins targeting former masked heroes in a cold-war landscape.\n\n"
            "Considered one of the greatest graphic novels of all time."
        ),
        "source_url": "https://www.goodreads.com/book/show/12345"
    }

    candidates = [
        {"metadata": cand_cv, "score": 0.95, "source": "ComicVine"},
        {"metadata": cand_gr, "score": 0.88, "source": "Goodreads"},
    ]

    merged = merge_best_metadata_fields(candidates)

    # Creators should come from ComicVine
    assert merged["writer"] == "Aldo Marsh"
    assert merged["penciller"] == "Dov Gibson"
    # Description must be the rich synopsis from Goodreads, not the 1-sentence stub
    assert "Hugo Award-winning" in merged["description"]
    # Both sources should be attributed
    assert "comicvine.gamespot.com" in merged["source_url"]
    assert "goodreads.com" in merged["source_url"]


def test_merge_best_metadata_creator_role_union():
    """Complementary creator credits across sources are combined into full creative team."""
    cand_a = {
        "series": "Vela",
        "number": "1",
        "writer": "Bryn K. Vance",
        "publisher": "Image",
        "source_url": "https://comicvine.gamespot.com/vela-1"
    }
    cand_b = {
        "series": "Vela",
        "number": "1",
        "writer": "Bryn K. Vance",
        "penciller": "Freya Stokes",
        "letterer": "Fonografiks",
        "source_url": "https://metron.cloud/issue/vela-1"
    }

    candidates = [
        (cand_a, 0.92, "https://comicvine.gamespot.com/vela-1"),
        (cand_b, 0.90, "https://metron.cloud/issue/vela-1"),
    ]

    merged = merge_best_metadata_fields(candidates)

    assert merged["writer"] == "Bryn K. Vance"
    assert merged["penciller"] == "Freya Stokes"
    assert merged["letterer"] == "Fonografiks"
    assert merged["publisher"] == "Image"


def test_merge_best_metadata_date_specificity():
    """Specific ISO YYYY-MM-DD date wins over a year-only date."""
    cand_year_only = {
        "series": "Nightward",
        "number": "404",
        "year": "1987",
        "publish_date": "1987",
        "source_url": "SourceA"
    }
    cand_full_date = {
        "series": "Nightward",
        "number": "404",
        "publish_date": "1987-02-15",
        "source_url": "SourceB"
    }

    candidates = [
        {"metadata": cand_year_only, "score": 0.94, "source": "SourceA"},
        {"metadata": cand_full_date, "score": 0.89, "source": "SourceB"},
    ]

    merged = merge_best_metadata_fields(candidates)

    assert merged["year"] == "1987"
    assert merged["month"] == "2"
    assert merged["day"] == "15"
    assert merged["publish_date"] == "1987-02-15"


def test_merge_best_metadata_lore_union():
    """Characters, teams, locations, and genres are unioned without duplicates."""
    cand1 = {
        "series": "Harbour Guild",
        "number": "1",
        "characters": "Skywarden, Nightward, Marvelous Mae",
        "teams": "Harbour Guild",
        "genres": ["Superhero", "Action"],
        "source_url": "Source1"
    }
    cand2 = {
        "series": "Harbour Guild",
        "number": "1",
        "characters": "Nightward, Flash, Amber Beacon",
        "teams": "Harbour Guild of Mockland",
        "genres": ["Adventure", "Superhero"],
        "source_url": "Source2"
    }

    candidates = [
        (cand1, 0.93, "Source1"),
        (cand2, 0.91, "Source2"),
    ]

    merged = merge_best_metadata_fields(candidates)

    chars = [c.strip() for c in merged["characters"].split(",")]
    assert set(chars) == {"Skywarden", "Nightward", "Marvelous Mae", "Flash", "Amber Beacon"}

    teams = [t.strip() for t in merged["teams"].split(",")]
    assert set(teams) == {"Harbour Guild", "Harbour Guild of Mockland"}

    assert set(merged["genres"]) == {"Superhero", "Action", "Adventure"}


def test_merge_best_metadata_distinct_issue_title():
    """Distinct story/chapter title is preferred over redundant series name."""
    cand_redundant = {
        "series": "Dustman",
        "title": "Dustman #1",
        "issue_title": "Dustman",
        "number": "1",
        "source_url": "Source1"
    }
    cand_story_title = {
        "series": "Dustman",
        "title": "Nap of the Fair",
        "issue_title": "Nap of the Fair",
        "number": "1",
        "source_url": "Source2"
    }

    candidates = [
        {"metadata": cand_redundant, "score": 0.95, "source": "Source1"},
        {"metadata": cand_story_title, "score": 0.88, "source": "Source2"},
    ]

    merged = merge_best_metadata_fields(candidates)

    assert merged["series"] == "Dustman"
    assert merged["issue_title"] == "Nap of the Fair"
    assert merged["number"] == "1"


def test_consolidate_all_candidates_end_to_end():
    """consolidate_all_candidates synthesizes fields across candidates belonging to the same issue."""
    raw = [
        ({
            "series": "Lampwright",
            "number": "1",
            "publisher": "Marvel",
            "writer": "Chaz Zeman",
            "source_url": "https://comicvine.gamespot.com/lampwright-1"
        }, 0.96, "ComicVine"),
        ({
            "series": "Lampwright",
            "number": "1",
            "publisher": "Marvel",
            "penciller": "Mario Chelli",
            "description": "Mark Mockdale must face his inner demons in this acclaimed new chapter.",
            "source_url": "https://metron.cloud/issue/lampwright-1"
        }, 0.91, "Metron")
    ]

    results = consolidate_all_candidates(raw)
    assert len(results) == 1
    best_meta, score, src_str = results[0]

    assert score == 0.96
    assert best_meta["series"] == "Lampwright"
    assert best_meta["number"] == "1"
    assert best_meta["writer"] == "Chaz Zeman"
    assert best_meta["penciller"] == "Mario Chelli"
    assert "Mark Mockdale" in best_meta["description"]
    assert "comicvine.gamespot.com" in src_str
    assert "metron.cloud" in src_str

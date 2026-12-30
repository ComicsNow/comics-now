"""Tests for the shared filename->query cleanser (tagger_app.core.query)."""
import pytest

from tagger_app.core.query import clean_search_query


@pytest.mark.parametrize("filename,expected", [
    # the motivating case: bracketed year/format dropped, bare '2' kept
    ("Harbour Guild vs Mockzilla vs Mong 2 (2026) (Digital).cbz",
     "Harbour Guild vs Mockzilla vs Mong 2"),
    # zero-padded issue numbers are stripped
    ("Newt-Man 002 (2024).cbz", "Newt-Man"),
    ("Vela 01.cbz", "Vela"),
    ("Lampwright 0007.cbz", "Lampwright"),
    # bare (non-zero-padded) numbers are kept
    ("Kaito 2.cbz", "Kaito 2"),
    ("100 Buttons 001.cbz", "100 Buttons"),   # title number kept, issue padding dropped
    # explicit volume / issue markers stripped
    ("Nightward v2 #5 (2016).cbz", "Nightward"),
    ("Dustman vol. 3.cbz", "Dustman"),
    # extension + internal whitespace normalization
    ("Clockkeepers   (1986).cbz", "Clockkeepers"),
])
def test_clean_search_query(filename, expected):
    assert clean_search_query(filename) == expected

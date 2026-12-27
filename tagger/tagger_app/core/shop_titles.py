"""Tidies book titles as bookshops print them."""
import re

_BINDING = re.compile(r'\s*\((?:paperback|hardback|board book|spiral bound)\)$', re.I)


def tidy_shop_title(raw):
    """One clean line: no binding, and no " - Series" ending that only repeats the title."""
    title = _BINDING.sub('', ' '.join(str(raw or '').split()))
    name, dash, series = title.rpartition(' - ')
    if dash and series.lower() in name.lower():
        return name
    return title

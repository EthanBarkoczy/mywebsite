"""Check local Cortelis pages without installing dependencies.

Run from the repository with: python scripts/check_site.py
This checks file references, not external URLs or interactive behavior.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

SITE = Path(__file__).resolve().parents[1] / "Littlestarter"
CSS_URL = re.compile(r"""url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)""")


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids = set()
        self.duplicate_ids = set()
        self.references = []
        self.example_cards = []
        self.card_links = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        element_id = attrs.get("id")
        if element_id in self.ids:
            self.duplicate_ids.add(element_id)
        if element_id:
            self.ids.add(element_id)

        for attr in ("href", "src"):
            if attrs.get(attr):
                self.references.append((self.getpos()[0], attrs[attr]))

        if tag == "article" and "example-card" in (attrs.get("class") or "").split():
            self.card_links = []
            self.example_cards.append(self.card_links)
        if self.card_links is not None and tag == "a":
            self.card_links.append(attrs.get("href"))

    def handle_endtag(self, tag):
        if tag == "article":
            self.card_links = None


def check_reference(source, line, reference, pages, errors):
    parts = urlsplit(reference)
    if parts.scheme or parts.netloc:
        return

    path = unquote(parts.path)
    if not path:
        target = source
    elif path.startswith("/"):
        target = (SITE / path.lstrip("/")).resolve()
    else:
        target = (source.parent / path).resolve()

    location = f"{source.relative_to(SITE)}:{line}"
    if not target.is_relative_to(SITE):
        errors.append(f"{location}: {reference!r} is outside the website folder")
        return
    if target.is_dir():
        target /= "index.html"
    if not target.is_file():
        errors.append(f"{location}: cannot find {reference!r}")
        return
    if parts.fragment and target in pages and unquote(parts.fragment) not in pages[target].ids:
        errors.append(f"{location}: missing anchor {reference!r}")


def main():
    pages = {}
    errors = []
    for html in sorted(SITE.rglob("*.html")):
        page = Page()
        page.feed(html.read_text(encoding="utf-8"))
        page.close()
        pages[html] = page
        for element_id in sorted(page.duplicate_ids):
            errors.append(f"{html.relative_to(SITE)}: duplicate id {element_id!r}")

    for source, page in pages.items():
        for line, reference in page.references:
            check_reference(source, line, reference, pages, errors)

    styles = sorted(SITE.rglob("*.css"))
    for css in styles:
        source = css.read_text(encoding="utf-8")
        # Keep line numbers intact while ignoring examples inside CSS comments.
        source = re.sub(r"/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), source, flags=re.S)
        for match in CSS_URL.finditer(source):
            reference = next(group for group in match.groups() if group is not None).strip()
            check_reference(css, source.count("\n", 0, match.start()) + 1, reference, pages, errors)

    galleries = {}
    for name in ("index.html", "examples.html"):
        page = pages.get(SITE / name)
        if not page or not page.example_cards:
            errors.append(f"{name}: no example cards found")
            continue
        destinations = []
        for number, links in enumerate(page.example_cards, 1):
            if len(links) != 2 or not links[0] or links[0] != links[1]:
                errors.append(f"{name}: card {number}'s photo and text links must have the same destination")
            else:
                destinations.append(links[0])
        if len(destinations) != len(set(destinations)):
            errors.append(f"{name}: more than one card points at the same concept")
        galleries[name] = destinations

    if len(galleries) == 2 and galleries["index.html"] != galleries["examples.html"]:
        errors.append("Home and Examples list different concepts or use a different order")

    # Keep the example-to-contact handoff working even when demo pages move.
    inquiry_paths = {
        "hedge/booking.html": "appointments",
        "roofing/estimate.html": "estimates",
        "landscaping/consultation.html": "consultations",
    }
    for demo, key in inquiry_paths.items():
        page = pages.get(SITE / "examples" / demo)
        link = f"../../contact.html?example={key}"
        if not page or not any(url == link for _, url in page.references):
            errors.append(f"examples/{demo}: missing follow-up link {link!r}")

    for error in errors:
        print(error)
    if errors:
        print(f"{len(errors)} problem(s) found.")
        return 1
    print(f"OK: {len(pages)} pages, {len(styles)} stylesheets, and both galleries checked.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

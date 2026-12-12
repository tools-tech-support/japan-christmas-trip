#!/usr/bin/env python3
"""Rebuild data/itinerary.json from agenda.html.

Reads every day section and stop of the daily board, follows each Google Maps
short link (maps.app.goo.gl) to read the place's coordinates, and writes the
file the Trip Map (index.html, the home page) loads. Run it after editing the agenda:

    python3 tools/build_itinerary.py

Stops without a map link stay in the list but are not drawn on the map.
"""
import html
import json
import pathlib
import re
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
# Links whose redirect has no coordinates in the URL.
MANUAL = {"https://maps.app.goo.gl/ZYFZ4FstW7B2Hy3PA": (35.4646808, 138.8037121)}  # Fuji Premium Hotel


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def resolve(url):
    base = url.split("?")[0]
    if base in MANUAL:
        return MANUAL[base]
    opener = urllib.request.build_opener(NoRedirect)
    try:
        opener.open(url, timeout=20)
        return None
    except urllib.error.HTTPError as e:
        loc = e.headers.get("Location", "")
    m = re.search(r"!3d(-?[\d.]+)!4d(-?[\d.]+)", loc) or re.search(r"@(-?[\d.]+),(-?[\d.]+)", loc)
    return (float(m.group(1)), float(m.group(2))) if m else None


def text(s):
    return html.unescape(re.sub(r"<[^>]+>", " ", s or "")).strip()


def main():
    h = (ROOT / "agenda.html").read_text(encoding="utf-8")
    starts = [m for m in re.finditer(r'<section class="trip-day" id="(slide-\d+)"', h)]
    days = []
    for k, m in enumerate(starts):
        end = starts[k + 1].start() if k + 1 < len(starts) else h.find('id="slide-3"', m.start())
        s = h[m.start():end]
        meta = re.search(r'<div class="day-subtitle-meta">(.*?)</div>', s, re.S).group(1)
        meta = [text(x) for x in re.findall(r"<span>(.*?)</span>", meta)]
        chips = {text(a): b for a, b in re.findall(r"<dt>(.*?)</dt><dd[^>]*>(.*?)</dd>", s, re.S)}
        stay = None
        if "Stay" in chips:
            link = re.findall(r'href="(https://maps[^"]+)"', chips["Stay"])
            name = text(re.sub(r"<a .*?</a>", "", chips["Stay"], flags=re.S))
            c = resolve(link[0]) if link else None
            stay = {"name": name, "lat": c and c[0], "lng": c and c[1], "map": link[0] if link else None}
        stops = []
        for li in re.findall(r'<li class="stop-row".*?</li>', s, re.S):
            def span(cls):
                r = re.search(r'<span class="' + cls + r'[^"]*">(.*?)</span>', li, re.S)
                return text(r.group(1)) if r else None
            note = re.findall(r'<span class="stop-note">(.*?)</span>', li)
            link = re.findall(r'href="(https://maps[^"]+)"', li)
            c = resolve(link[0]) if link else None
            kind = re.search(r"stop-type--(\w+)", li)
            stops.append({
                "seq": span("stop-seq"), "type": span("stop-type"), "kind": kind and kind.group(1),
                "name": span("stop-name"), "note": text(note[0]) if note and text(note[0]) != "—" else None,
                "map": link[0] if link else None, "lat": c and c[0], "lng": c and c[1],
            })
        kick = chips.get("Kick-off") or chips.get("Train departure")
        days.append({
            "n": k + 1, "slide": m.group(1),
            "date": re.search(r'datetime="(\d{4}-\d\d-\d\d)"', s).group(1),
            "title": text(re.search(r'<h3 id="day-\d+-title">(.*?)</h3>', s).group(1)),
            "gate": meta[0] if meta else "", "route": meta[-1] if meta else "",
            "start": text(chips.get("Start")) or None, "kickoff": text(kick) or None,
            "stay": stay, "stops": stops,
        })
        missing = [x["name"] for x in stops if x["map"] and x["lat"] is None]
        print(f"D{k + 1:02d} {days[-1]['title']}: {len(stops)} stops" + (f", no coordinates for {missing}" if missing else ""))
    out = ROOT / "data" / "itinerary.json"
    out.write_text(json.dumps({"days": days}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"wrote {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()

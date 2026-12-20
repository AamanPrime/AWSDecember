"""Render the directory basemap from the OpenFreeMap planet build used by Panaah."""

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import mapbox_vector_tile
import requests
from PIL import Image, ImageDraw


SOURCE = "https://tiles.openfreemap.org/planet/20261214_190122_pt/12"
OUTPUT = Path(__file__).resolve().parents[1] / "web/public/delhi-city.webp"
SIZE = 512
WEST, NORTH = 2920, 1703
WIDTH = 10


def render(path):
    x, y = map(int, path.stem.split("-"))
    if not path.exists():
        response = requests.get(f"{SOURCE}/{x}/{y}.pbf", timeout=25)
        response.raise_for_status()
        path.write_bytes(response.content)
    layers = mapbox_vector_tile.decode(path.read_bytes(), default_options={"y_coord_down": True})
    side = 2 * SIZE
    image = Image.new("RGB", (side, side), "#eeede9")
    draw = ImageDraw.Draw(image)

    def shapes(layer, kind):
        source = layers.get(layer, {"features": [], "extent": 4096})
        scale = side / source["extent"]
        for feature in source["features"]:
            geo = feature["geometry"]
            if geo["type"] not in (kind, "Multi" + kind):
                continue
            multi = geo["type"].startswith("Multi")
            for piece in geo["coordinates"] if multi else [geo["coordinates"]]:
                points = piece[0] if kind == "Polygon" else piece
                yield feature["properties"], [(round(a * scale), round(b * scale)) for a, b in points]

    for layer in ["landuse", "landcover", "water"]:
        for props, points in shapes(layer, "Polygon"):
            group = props.get("class")
            fill = "#e7e6e0"
            if layer == "water":
                fill = "#a5d4ee"
            elif group in ("wood", "forest"):
                fill = "#bfdcbb"
            elif group in ("park", "pitch", "grass", "cemetery", "zoo", "grassland", "stadium"):
                fill = "#cee5bf"
            elif group == "farmland":
                fill = "#e1e9d4"
            if len(points) > 2:
                draw.polygon(points, fill)
    for props, points in shapes("waterway", "LineString"):
        if props.get("class") in ("river", "canal", "stream"):
            draw.line(points, "#a5d4ee", width=4)
    roads = list(shapes("transportation", "LineString"))
    widths = {"minor": 2, "tertiary": 3, "secondary": 5, "primary": 7, "trunk": 9, "motorway": 11}
    for props, points in roads:
        if props.get("class") == "rail":
            draw.line(points, "#cfcdc7", width=4)
            draw.line(points, "#fff", width=1)
    for major in (False, True):
        for outline in (True, False):
            for props, points in roads:
                width = widths.get(props.get("class"), 0)
                if not width or (width >= 7) != major:
                    continue
                if outline and width < 5:
                    continue
                color = "#d7d4ca" if outline else ("#fff9ea" if major else "#fff")
                draw.line(points, color, width=width + 3 * outline, joint="curve")
    return (x - WEST, y - NORTH), image.resize((SIZE, SIZE), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cache", type=Path, help="Directory for zoom-12 tile files")
    cache = parser.parse_args().cache
    cache.mkdir(exist_ok=True, parents=True)
    tiles = [cache / f"{WEST+x}-{NORTH+y}.pbf" for x in range(WIDTH) for y in range(WIDTH)]
    city = Image.new("RGB", (SIZE * WIDTH, SIZE * WIDTH))
    with ProcessPoolExecutor(4) as pool:
        for (x, y), tile in pool.map(render, tiles):
            city.paste(tile, (x * SIZE, y * SIZE))
    city.save(OUTPUT, quality=89, method=5)
    with Image.open(OUTPUT) as source:
        source.resize((1600, 1600), Image.Resampling.LANCZOS).save(
            OUTPUT.parents[1] / "src/delhi-overview.webp", quality=88, method=5
        )

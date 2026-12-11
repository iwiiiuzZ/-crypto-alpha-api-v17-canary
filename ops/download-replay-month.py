"""Download a complete monthly USD-M candle archive for structural replay."""
import calendar
import csv
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
from io import BytesIO, TextIOWrapper
import json
import math
from pathlib import Path
import sys
import time
from urllib.request import urlopen
from zipfile import ZipFile

month, output = sys.argv[1:]
first = datetime.strptime(month, "%Y-%m").replace(tzinfo=timezone.utc)
output = Path(output)
output.mkdir(parents=True, exist_ok=True)
intervals = {"1m": 60, "15m": 900, "1h": 3600, "4h": 14400}

def get(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=20) as response:
                return response.read()
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2**attempt)

def collect(pair):
    asset, frame = pair
    symbol = asset + "USDT"
    stem = f"{symbol}-{frame}-{month}"
    url = f"https://data.binance.vision/data/futures/um/monthly/klines/{symbol}/{frame}/{stem}.zip"
    body = get(url)
    digest = sha256(body).hexdigest()
    if digest != get(url + ".CHECKSUM").decode().split()[0]:
        raise ValueError(f"{stem}: checksum mismatch")
    rows = []
    step = intervals[frame]
    start = int(first.timestamp())
    with ZipFile(BytesIO(body)) as archive, archive.open(stem + ".csv") as source:
        for i, row in enumerate(csv.reader(TextIOWrapper(source))):
            if i == 0 and row[0] == "open_time":
                continue
            stamp = int(row[0])
            if stamp != (start + len(rows) * step) * 1000:
                raise ValueError(f"{stem}: timestamp gap or incorrect month")
            o,h,l,c,v = map(float, row[1:6])
            if not all(map(math.isfinite, (o,h,l,c,v))) or not (0 < l <= min(o,c) <= max(o,c) <= h and v >= 0):
                raise ValueError(f"{stem}: invalid bar")
            ts = datetime.fromtimestamp(stamp/1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00","Z")
            rows.append(dict(ts=ts,o=o,h=h,l=l,c=c,volume=v,confirmed=True))
    if len(rows) != calendar.monthrange(first.year, first.month)[1]*86400//step:
        raise ValueError(f"{stem}: incomplete month")
    (output/f"{asset}-{frame}.json").write_text(json.dumps(rows, separators=(",",":")))
    return dict(asset=asset, frame=frame, url=url, sha256=digest, rows=len(rows))

with ThreadPoolExecutor(max_workers=4) as pool:
    receipts = list(pool.map(collect, [(asset, frame) for asset in ["BTC","ZEC"] for frame in intervals]))
(output/"sources.json").write_text(json.dumps(receipts))

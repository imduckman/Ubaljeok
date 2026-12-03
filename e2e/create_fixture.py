"""테스트 API 컨테이너에서 실행. 개인 사진 없이 최근 EXIF JPEG를 생성한다."""

import base64
import io
import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from PIL import Image
from sqlalchemy import text

from app.core.db import get_engine


def dms(value):
    degrees = int(value)
    minutes = (value - degrees) * 60
    return float(degrees), float(int(minutes)), round((minutes - int(minutes)) * 60, 4)


with get_engine().connect() as connection:
    region = connection.execute(text("""
        SELECT r.region_code, r.name,
               ST_Y(ST_PointOnSurface(r.boundary)), ST_X(ST_PointOnSurface(r.boundary))
        FROM regions r LEFT JOIN properties p ON p.region_id = r.id
        WHERE p.region_id IS NULL ORDER BY r.region_code LIMIT 1
    """)).one()

code, name, lat, lon = region
exif = Image.Exif()
exif.get_ifd(0x8769)[0x9003] = (datetime.now(ZoneInfo("Asia/Seoul")) - timedelta(days=1)).strftime("%Y:%m:%d 12:00:00")
gps = exif.get_ifd(0x8825)
gps[1], gps[2], gps[3], gps[4] = "N", dms(lat), "E", dms(lon)
image = io.BytesIO()
Image.new("RGB", (64, 48), (230, 55, 120)).save(image, "JPEG", exif=exif.tobytes())
print(json.dumps({"regionCode": code, "regionName": name, "photoBase64": base64.b64encode(image.getvalue()).decode()}, ensure_ascii=False))
